import type { AgentEnv } from './agent-env.ts';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Codex, type ModelReasoningEffort } from '@openai/codex-sdk';
import type { ProviderDescriptor, SessionEventBody } from '../../../../../contracts/api.ts';
import { clip, summarize, type EventLimits } from '../events.ts';
import { codexEnv, codexProviderConfig, codexServerName, deniedTools, listAppServerModels, readAppServerAccount, readAppServerSandbox, runAppServerTurn, type AppServerLaunch } from './codex-app-server.ts';
import { codexGuardConfig, governCodexTurn, SANDBOXED_MODE, type CodexPolicyOptions } from './codex-policy.ts';
import { configuredModels } from './models.ts';
import { ensureOllamaContext } from './ollama-context.ts';
import type { McpLaunch, ProviderAdapter, TurnContext } from './types.ts';

export type CodexTransport = 'app-server' | 'sdk';

const HOOKS_NOTICE = {
  title: 'Codex hooks',
  text: "Codex enforces this repository's hooks only after they are trusted in Codex /hooks. This app cannot see whether they are, and Codex reports no hook activity to it.",
};

const FULL_ACCESS = { value: 'danger-full-access', label: 'Full access, no approvals', note: 'No sandbox and approval policy "never": Codex runs any command and writes anywhere without asking, so ERZA receives no requests. The command rules ERZA writes still forbid what its floor refuses, but only commands Codex can match by their words; a script that builds its own command gets past them. Codex runs from a settings folder ERZA owns (sign in there once). The project must allow it first, under Approvals. It has no sandbox, so the floor cannot hold here, and it is refused when the agent sandbox is required.', dangerous: true, projectOptIn: true, unsandboxed: true };
const SANDBOXED = { value: SANDBOXED_MODE, label: 'Sandboxed, no approvals', ownShell: true, needsSandbox: true, note: "Codex works without asking inside an OS sandbox: it writes only in this project and cannot read ERZA's data folder. ERZA's command rules still apply. Refused when the sandbox is not available." };

const SKILLS_NOTE = 'Codex cannot be limited to the skills chosen for a session: they are named in the request with their files, and Codex also keeps every skill it finds on its own.';

// What Codex can do here depends on the transport: only the app-server sends approval requests to its client.
export function codexDescriptor(transport: CodexTransport): ProviderDescriptor {
  const viaAppServer = transport === 'app-server';
  return {
    id: 'codex',
    name: 'Codex',
    modes: viaAppServer
      ? [
        { value: 'read-only', asks: true, ownShell: true, label: 'Read-only sandbox', note: 'Codex may read and run read-only commands. Anything more, and MCP tool calls that need approval, come here for your decision.' },
        { value: 'workspace-write', label: 'Workspace write sandbox', note: 'Codex may write inside this project. Anything beyond it, and MCP tool calls that need approval, come here for your decision.' },
        SANDBOXED,
        FULL_ACCESS,
      ]
      : [
        { value: 'read-only', label: 'Read-only sandbox', note: 'Codex may read and run read-only commands; it cannot write.' },
        { value: 'workspace-write', label: 'Workspace write sandbox', note: 'Codex may write inside this repository. Approvals are not available through the Codex SDK.' },
        FULL_ACCESS,
      ],
    defaultMode: 'read-only',
    capabilities: { approvals: viaAppServer, resume: true, cancel: true, hookEvents: false, mcp: true, skillAllowlist: false, mcpOnlyProject: false, compact: viaAppServer },
    notes: viaAppServer
      ? [
        'Runs Codex through its app-server, the interface its own apps use, in the project root with your own codex login.',
        'A command outside the sandbox, a file change it asks about, or an MCP tool call that needs approval comes here, and Codex waits for your decision.',
        'Codex runs project hooks only after they are trusted in Codex /hooks. This app cannot see whether they are trusted.',
        'Allow for this session covers the exact command, or further changes to the same files, until the session ends. An MCP tool call is always asked about one at a time.',
        'Codex takes no step or spending limit from ERZA, so a run nobody watches is stopped by ERZA\'s time limit alone.',
        SKILLS_NOTE,
      ]
      : [
        'Runs Codex through the Codex SDK (codex exec) in the project root, with your own codex login.',
        'Approvals are not available through the Codex SDK: the run uses approval policy "never" inside the sandbox you choose, so an action needing approval fails instead of asking.',
        'MCP connections enabled for the project are started for Codex too, but a tool call that needs approval is refused, because the SDK cannot ask.',
        'Codex runs project hooks only after they are trusted in Codex /hooks. This app cannot see whether they are trusted, and the SDK reports no hook activity.',
        'An MCP connection whose environment value would clash with this app\'s own environment cannot be passed to the Codex SDK without putting it on a command line, so such a session is refused; the app-server transport has no such limit.',
        'Codex takes no step or spending limit from ERZA, so a run nobody watches is stopped by ERZA\'s time limit alone.',
        SKILLS_NOTE,
      ],
    notice: HOOKS_NOTICE,
    study: { mode: 'read-only', enforced: false, limit: "The sandbox is read-only, so nothing is written, and no MCP server is passed. Codex decides itself whether to load this project's hooks, settings and skills, and ERZA cannot turn that off; it can still run read-only commands." },
  };
}

// The binary the Codex SDK ships, for when no codex command is on PATH: @openai/codex-<platform>-<arch>/vendor/<triple>/bin.
export function bundledCodex(): string | null {
  try {
    const sdk = createRequire(import.meta.url);
    const cli = createRequire(sdk.resolve('@openai/codex/package.json'));
    const vendor = path.join(path.dirname(cli.resolve(`@openai/codex-${process.platform}-${process.arch}/package.json`)), 'vendor');
    const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
    for (const triple of fs.readdirSync(vendor)) {
      const candidate = path.join(vendor, triple, 'bin', name);
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* not installed with its platform package */ }
  return null;
}

type Loose = Record<string, unknown>;

// Codex SDK thread events to session events. Only completed items are shown, so a streamed item appears once.
export function mapCodexEvent(event: unknown, limits: EventLimits): SessionEventBody[] {
  const e = event as Loose;
  const out = (s: string) => clip(s, limits.outputChars);
  const brief = (s: string) => clip(s, limits.summaryChars);
  switch (e?.type) {
    case 'thread.started': return [{ kind: 'init', providerSessionId: String(e.thread_id ?? '') }];
    case 'turn.completed': return [{ kind: 'result', ok: true, subtype: 'completed', usage: e.usage as Record<string, number> | undefined }];
    case 'turn.failed': return [{ kind: 'result', ok: false, subtype: 'failed', text: out(String((e.error as Loose)?.message ?? 'turn failed')) }];
    case 'error': return [{ kind: 'error', message: out(String(e.message ?? 'Codex reported an error')) }];
    case 'item.started': {
      const item = e.item as Loose;
      return item?.type === 'command_execution' ? [{ kind: 'tool', phase: 'call', toolId: String(item.id), name: 'command', summary: brief(String(item.command ?? '')) }] : [];
    }
    case 'item.completed': {
      const item = e.item as Loose;
      switch (item?.type) {
        case 'agent_message': return String(item.text ?? '').trim() ? [{ kind: 'text', text: String(item.text) }] : [];
        case 'command_execution': return [{
          kind: 'tool', phase: 'result', toolId: String(item.id), name: 'command', summary: brief(String(item.command ?? '')),
          isError: item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0), output: out(String(item.aggregated_output ?? '')),
        }];
        case 'file_change': {
          const changes = (Array.isArray(item.changes) ? item.changes : []) as Loose[];
          const summary = changes.map((c) => `${c.kind} ${c.path}`).join('\n');
          return [{ kind: 'tool', phase: 'result', toolId: String(item.id), name: 'file change', summary: brief(summary), isError: item.status === 'failed', output: summary, paths: changes.map((c) => String(c.path ?? '')).filter(Boolean) }];
        }
        case 'mcp_tool_call': return [{ kind: 'tool', phase: 'result', toolId: String(item.id), name: `${item.server}/${item.tool}`, summary: summarize(item.arguments, limits.summaryChars), isError: item.status === 'failed', output: out(JSON.stringify(item.result ?? item.error ?? '')) }];
        case 'web_search': return [{ kind: 'tool', phase: 'result', toolId: String(item.id), name: 'web search', summary: brief(String(item.query ?? '')) }];
        case 'todo_list': return [{ kind: 'text', text: ((Array.isArray(item.items) ? item.items : []) as Loose[]).map((t) => `${t.completed ? '[x]' : '[ ]'} ${t.text}`).join('\n') }];
        case 'error': return [{ kind: 'error', message: out(String(item.message ?? '')) }];
        default: return [];
      }
    }
    default: return [];
  }
}

type Sandbox = 'read-only' | 'workspace-write' | 'danger-full-access';

type CodexServer = Record<string, string | string[] | Record<string, string>>;

// Codex takes MCP servers as config overrides, which travel on its command line, so every value goes through its
// environment and is referenced by name. A name already taken there with another value cannot: it is reported as a
// clash and the turn refused, rather than the value written onto the command line.
export function codexMcpConfig(servers: McpLaunch[], base: NodeJS.ProcessEnv): { config: Record<string, CodexServer>; env: Record<string, string>; clashes: string[] } {
  const env: Record<string, string> = {};
  const config: Record<string, CodexServer> = {};
  const clashes: string[] = [];
  servers.forEach((s, n) => {
    const name = codexServerName(s.name);
    if (s.transport === 'stdio') {
      const clash = Object.entries(s.env).filter(([k, v]) => (base[k] !== undefined && base[k] !== v) || (env[k] !== undefined && env[k] !== v)).map(([k]) => k);
      if (clash.length) clashes.push(`${s.name} (${clash.join(', ')})`);
      for (const [k, v] of Object.entries(s.env)) if (!clash.includes(k)) env[k] = v;
      config[name] = { command: s.command, args: s.args, env_vars: Object.keys(s.env).filter((k) => !clash.includes(k)), ...(deniedTools(s).length ? { disabled_tools: deniedTools(s) } : {}) };
    } else {
      const names = Object.fromEntries(Object.entries(s.headers).map(([header, value], i) => { const key = `ACC_MCP_${n}_${i}`; env[key] = value; return [header, key]; }));
      config[name] = { url: s.url, ...(Object.keys(names).length ? { env_http_headers: names } : {}), ...(deniedTools(s).length ? { disabled_tools: deniedTools(s) } : {}) };
    }
  });
  return { config, env, clashes };
}

async function runSdkTurn(ctx: TurnContext, options: { executable: () => string | null; model: string | null; limits: EventLimits; agentEnv: AgentEnv; policy: CodexPolicyOptions }): Promise<void> {
  const executable = options.executable();
  const base = options.agentEnv('codex', [ctx.launch?.keyEnv]);
  const mcp = codexMcpConfig(ctx.mcpServers, base);
  if (mcp.clashes.length) throw new Error(`The Codex SDK can take an MCP connection's environment values only through its own environment, and these are already set there to something else: ${mcp.clashes.join('; ')}. Passing them would put them on a command line, so the session was not started. Use the app-server transport (ACC_CODEX_TRANSPORT=app-server) or turn the connection off for this project.`);
  const inherited = Object.fromEntries(Object.entries(base).filter((e): e is [string, string] => typeof e[1] === 'string'));
  const config = { ...(ctx.mcpServers.length ? { mcp_servers: mcp.config } : {}), ...codexProviderConfig(ctx.launch), ...codexGuardConfig(ctx.mode, options.policy) };
  const codex = new Codex({
    ...(executable ? { codexPathOverride: executable } : {}),
    ...(Object.keys(config).length ? { config } : {}),
    // Given an env, the SDK inherits nothing, so the filtered one goes first.
    env: { ...inherited, ...mcp.env, ...codexEnv(ctx) },
  });
  // Codex refuses to run outside a git repository unless told to; a general project folder has none.
  const model = ctx.model ?? options.model;
  const ungitted = !fs.existsSync(path.join(ctx.root, '.git'));
  if (ungitted && !ctx.resume) ctx.emit({ kind: 'log', text: 'This folder is not a git repository, so Codex runs with its git check skipped: what it changes cannot be undone with git.' });
  const threadOptions = { workingDirectory: ctx.root, sandboxMode: ctx.mode as Sandbox, approvalPolicy: 'never' as const, skipGitRepoCheck: ungitted, ...(model ? { model } : {}), ...(ctx.effort ? { modelReasoningEffort: ctx.effort as ModelReasoningEffort } : {}) };
  const thread = ctx.resume ? codex.resumeThread(ctx.resume, threadOptions) : codex.startThread(threadOptions);
  const { events } = await thread.runStreamed(ctx.prompt, { signal: ctx.signal });
  for await (const event of events) for (const mapped of mapCodexEvent(event, options.limits)) ctx.emit(mapped);
}

export interface CodexOptions {
  executable: () => string | null;
  model: string | null;
  // Offered when the app-server cannot list its models.
  fallbackModels?: string[];
  limits: EventLimits;
  transport: CodexTransport;
  startupTimeoutMs: number;
  stopGraceMs: number;
  clientName: string;
  agentEnv: AgentEnv;
  policy: CodexPolicyOptions;
  // How the app-server is started; tests point it at a stand-in. Left out: the codex binary with `app-server`.
  launch?: AppServerLaunch;
}

export function createCodexProvider(options: CodexOptions): ProviderAdapter {
  const appServerLaunch = (): AppServerLaunch => {
    if (options.launch) return options.launch;
    const command = options.executable() ?? bundledCodex();
    if (!command) throw new Error('The Codex executable was not found: put codex on PATH, set ACC_CODEX_PATH, or reinstall dependencies.');
    return { command, args: ['app-server'] };
  };
  return {
    descriptor: codexDescriptor(options.transport),
    needsProgram: true,
    bundledLabel: 'bundled with the Codex SDK',
    signInHint: "Run 'codex login' in a terminal once (or set CODEX_API_KEY), then try again.",
    executable: options.executable,
    runTurn: async (asked) => {
      const ctx = governCodexTurn(asked, options.policy);
      if (ctx.launch?.ollama) await ensureOllamaContext(ctx.launch.ollama, options.startupTimeoutMs);
      return options.transport === 'app-server'
        ? runAppServerTurn(ctx, { guard: codexGuardConfig(ctx.mode, options.policy), launch: appServerLaunch(), model: options.model, limits: options.limits, startupTimeoutMs: options.startupTimeoutMs, stopGraceMs: options.stopGraceMs, clientName: options.clientName, agentEnv: options.agentEnv })
        : runSdkTurn(ctx, options);
    },
    sandboxReadiness: async () => (options.transport === 'app-server'
      ? readAppServerSandbox({ launch: appServerLaunch(), startupTimeoutMs: options.startupTimeoutMs, clientName: options.clientName, agentEnv: options.agentEnv, limits: options.limits })
      : { available: false, backend: null, reason: 'The Codex SDK transport cannot take a permission profile; use the app-server transport.' }),
    listModels: async () => {
      try { return await listAppServerModels({ launch: appServerLaunch(), startupTimeoutMs: options.startupTimeoutMs, clientName: options.clientName, agentEnv: options.agentEnv, limits: options.limits }); } catch (e) { return configuredModels(options.fallbackModels, e, 'ACC_CODEX_MODELS'); }
    },
    // The SDK transport cannot read the account, so it stays unknown there.
    ...(options.transport === 'app-server' ? { account: async () => readAppServerAccount({ launch: appServerLaunch(), startupTimeoutMs: options.startupTimeoutMs, clientName: options.clientName, agentEnv: options.agentEnv, limits: options.limits }) } : {}),
  };
}
