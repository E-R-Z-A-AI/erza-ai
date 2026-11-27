import fs from 'node:fs';
import os from 'node:os';
import type { ContextUse, RuntimeSandbox, SessionEventBody } from '../../../../../contracts/api.ts';
import type { AgentEnv } from './agent-env.ts';
import { clip, inputKey, summarize, type EventLimits } from '../events.ts';
import { COMPACT_COMMAND } from '../handoff.ts';
import { retellAfterCompaction } from '../handoff-record.ts';
import { checkEffectiveMode, ModeMismatchError } from './codex-effective-mode.ts';
import { SANDBOXED_MODE } from './codex-policy.ts';
import { record, RpcProcess, text, type Loose, type StdioLaunch } from './stdio-rpc.ts';
import type { AccountState, ApprovalDetail, McpLaunch, ModelList, ProfileLaunch, SessionGrant, TurnContext } from './types.ts';

export type AppServerLaunch = StdioLaunch;
export interface AppServerOptions { guard: Record<string, unknown>; launch: AppServerLaunch; model: string | null; limits: EventLimits; startupTimeoutMs: number; stopGraceMs: number; clientName: string; agentEnv: AgentEnv }

const PROFILE_PROVIDER = 'erza_profile';

// A profile's own endpoint as a Codex model provider, for this thread only. Codex speaks only the Responses wire API to
// a custom provider; keyEnv names the variable holding its key, and a local server such as Ollama needs none.
export function codexProviderConfig(launch: ProfileLaunch | undefined): Record<string, number | string | Record<string, Record<string, string>>> {
  if (!launch?.baseUrl) return {};
  return {
    ...(launch.contextWindow ? { model_context_window: launch.contextWindow } : {}),
    model_provider: PROFILE_PROVIDER,
    model_providers: { [PROFILE_PROVIDER]: { name: 'ERZA agent profile', base_url: launch.baseUrl, wire_api: 'responses', ...(launch.keyEnv ? { env_key: launch.keyEnv } : {}) } },
  };
}

// A profile with its own home runs on a Codex settings folder of its own, made on first use.
export function codexEnv(ctx: Pick<TurnContext, 'env' | 'launch'>): Record<string, string> {
  const home = ctx.launch?.home;
  if (!home) return ctx.env ?? {};
  fs.mkdirSync(home, { recursive: true });
  return { ...ctx.env, CODEX_HOME: home };
}

const toml = (v: unknown): string => (typeof v === 'object' && v !== null ? `{${Object.entries(v).map(([k, x]) => `${k}=${toml(x)}`).join(',')}}` : JSON.stringify(v));

// The same settings as -c flags for the process: its turns check the provider against the process's own config, so a
// provider named only on the thread is refused ("This chat uses erza_profile, but your current provider is openai").
export function codexConfigArgs(config: Record<string, unknown>): string[] {
  return Object.entries(config).flatMap(([key, value]) => (typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([inner, v]) => ['-c', `${key}.${inner}=${toml(v)}`])
    : ['-c', `${key}=${toml(value)}`]));
}

async function openAppServer(rpc: RpcProcess, clientName: string, timeoutMs: number, stopped: Promise<never>): Promise<void> {
  await Promise.race([rpc.call('initialize', { clientInfo: { name: clientName, title: null, version: '1' }, capabilities: { experimentalApi: true, requestAttestation: false } }, timeoutMs), stopped]);
  rpc.notify('initialized');
}

// The models the app-server offers in its own picker, hidden ones left out.
export async function listAppServerModels(o: Pick<AppServerOptions, 'launch' | 'startupTimeoutMs' | 'clientName' | 'agentEnv' | 'limits'>): Promise<ModelList> {
  const rpc = new RpcProcess(o.launch, os.tmpdir(), () => {}, { name: 'The app-server', tailChars: o.limits.outputChars, stopGraceMs: o.startupTimeoutMs, env: o.agentEnv('codex') });
  const stopped = rpc.exited.then((why) => { throw new Error(why); });
  stopped.catch(() => {});
  try {
    await openAppServer(rpc, o.clientName, o.startupTimeoutMs, stopped);
    const models: ModelList['models'] = [];
    const cursors = new Set<string>();
    let cursor: string | null = null;
    do {
      const page: Loose = await Promise.race([rpc.call('model/list', { includeHidden: false, ...(cursor ? { cursor } : {}) }, o.startupTimeoutMs), stopped]);
      for (const m of (Array.isArray(page.data) ? page.data : []).map(record)) {
        const id = text(m.model) || text(m.id);
        if (id && m.hidden !== true) models.push({ id, label: text(m.displayName) || id, description: text(m.description) });
      }
      cursor = text(page.nextCursor) || null;
      if (cursor && cursors.has(cursor)) break;
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return { models, problem: null };
  } finally {
    rpc.close();
  }
}

// Whether Codex's own sandbox is ready to enforce a permission profile; no thread is started.
export async function readAppServerSandbox(o: Pick<AppServerOptions, 'launch' | 'startupTimeoutMs' | 'clientName' | 'agentEnv' | 'limits'>): Promise<RuntimeSandbox> {
  if (process.platform !== 'win32') return { available: false, backend: null, reason: "ERZA checks Codex's sandbox on Windows only." };
  const rpc = new RpcProcess(o.launch, os.tmpdir(), () => {}, { name: 'The app-server', tailChars: o.limits.outputChars, stopGraceMs: o.startupTimeoutMs, env: o.agentEnv('codex') });
  const stopped = rpc.exited.then((why) => { throw new Error(why); });
  stopped.catch(() => {});
  try {
    await openAppServer(rpc, o.clientName, o.startupTimeoutMs, stopped);
    const status = text((await Promise.race([rpc.call('windowsSandbox/readiness', {}, o.startupTimeoutMs), stopped])).status);
    return status === 'ready' ? { available: true, backend: 'codex', reason: '' } : { available: false, backend: null, reason: `Codex's Windows sandbox is not ready (${status || 'no status'}). Open Codex once and accept its sandbox setup.` };
  } finally {
    rpc.close();
  }
}

// Sign-in and usage limit as the app-server reports them (account/read, account/rateLimits/read); no turn is started.
export async function readAppServerAccount(o: Pick<AppServerOptions, 'launch' | 'startupTimeoutMs' | 'clientName' | 'agentEnv' | 'limits'>): Promise<AccountState> {
  const rpc = new RpcProcess(o.launch, os.tmpdir(), () => {}, { name: 'The app-server', tailChars: o.limits.outputChars, stopGraceMs: o.startupTimeoutMs, env: o.agentEnv('codex') });
  const stopped = rpc.exited.then((why) => { throw new Error(why); });
  stopped.catch(() => {});
  try {
    await openAppServer(rpc, o.clientName, o.startupTimeoutMs, stopped);
    const account: Loose = await Promise.race([rpc.call('account/read', {}, o.startupTimeoutMs), stopped]);
    if (!account.account) return { signedIn: account.requiresOpenaiAuth === false ? null : false, limited: false, until: null, detail: 'Codex is not signed in.' };
    // An API key has no plan limit to read.
    if (record(account.account).type !== 'chatgpt') return { signedIn: true, limited: false, until: null, detail: 'Signed in with an API key.' };
    const usage: Loose = await Promise.race([rpc.call('account/rateLimits/read', {}, o.startupTimeoutMs), stopped]);
    const limits = record(usage.rateLimits);
    const windows = [record(limits.primary), record(limits.secondary)].filter((w) => typeof w.usedPercent === 'number');
    const full = windows.filter((w) => (w.usedPercent as number) >= 100 && typeof w.resetsAt === 'number').map((w) => w.resetsAt as number);
    const limited = usage.ordinaryUsageAllowed === false || limits.rateLimitReachedType != null || full.length > 0;
    const until = full.length ? new Date(Math.max(...full) * 1000).toISOString() : null;
    return { signedIn: true, limited, until, detail: limited ? 'The usage limit of the Codex plan is reached.' : 'Signed in; the plan has usage left.' };
  } finally {
    rpc.close();
  }
}

// MCP servers as thread configuration. Values travel over the private stdin pipe, never on a command line.
export const codexServerName = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_');

export const deniedTools = (s: McpLaunch) => Object.entries(s.toolRules ?? {}).flatMap(([tool, rule]) => (rule === 'deny' ? [tool] : []));

export function appServerMcpConfig(servers: McpLaunch[]): Record<string, Loose> {
  return Object.fromEntries(servers.map((s) => [
    codexServerName(s.name),
    {
      ...(s.transport === 'stdio' ? { command: s.command, args: s.args, env: s.env } : { url: s.url, ...(Object.keys(s.headers).length ? { http_headers: s.headers } : {}) }),
      ...(deniedTools(s).length ? { disabled_tools: deniedTools(s) } : {}),
    },
  ]));
}

export const changePaths = (changes: Loose[]): string[] => changes.flatMap((c) => [text(c.path), text(record(c.kind).move_path)].filter(Boolean));

// Input typed into a running command, a command the person runs in the terminal, or no command at all cannot be judged
// from what the request says, so only the person answers them; a named command is still screened for danger.
export function commandRequest(params: Loose, brief: (s: string) => string): { summary: string; grant?: SessionGrant; detail: ApprovalDetail } {
  const command = text(params.command);
  const kind = text(params.kind) || 'command';
  if (kind === 'writeStdin') return { summary: brief(`input to the running ${command || 'command'}`), detail: { opaque: true } };
  const summary = brief(command || text(params.reason) || 'a command outside the sandbox');
  if (!command) return { summary, detail: { opaque: true } };
  if (kind !== 'command') return { summary, detail: { command, opaque: true } };
  return { summary, detail: { command, ...(text(params.cwd) ? { cwd: text(params.cwd) } : {}) }, grant: { keys: [`command:${text(params.cwd)}\n${command}`], covers: `this exact command whenever Codex runs it again in this session: ${brief(command)}` } };
}

function mcpResultText(item: Loose): string {
  const content = record(item.result).content;
  if (Array.isArray(content)) return content.map((c) => text(record(c).text)).filter(Boolean).join('\n');
  return text(record(item.error).message) || JSON.stringify(item.result ?? item.error ?? '');
}

// One app-server thread item to session events. Only the item kinds a person reads are shown.
export function mapAppServerItem(phase: 'started' | 'completed', item: Loose, limits: EventLimits): SessionEventBody[] {
  const out = (s: string) => clip(s, limits.outputChars);
  const brief = (s: string) => clip(s, limits.summaryChars);
  const id = text(item.id);
  switch (item.type) {
    case 'agentMessage': return phase === 'completed' && text(item.text).trim() ? [{ kind: 'text', text: text(item.text) }] : [];
    case 'plan': return phase === 'completed' && text(item.text).trim() ? [{ kind: 'text', text: text(item.text) }] : [];
    case 'commandExecution': return phase === 'started'
      ? [{ kind: 'tool', phase: 'call', toolId: id, name: 'command', summary: brief(text(item.command)) }]
      : [{ kind: 'tool', phase: 'result', toolId: id, name: 'command', summary: brief(text(item.command)), isError: item.status !== 'completed' || (typeof item.exitCode === 'number' && item.exitCode !== 0), output: out(text(item.aggregatedOutput)) }];
    case 'fileChange': {
      if (phase === 'started') return [];
      const changes = (Array.isArray(item.changes) ? item.changes : []).map(record);
      const summary = changes.map((c) => `${text(record(c.kind).type) || 'change'} ${text(c.path)}`).join('\n');
      const paths = changePaths(changes);
      return [{ kind: 'tool', phase: 'result', toolId: id, name: 'file change', summary: brief(summary), isError: item.status !== 'completed', output: summary, paths }];
    }
    case 'mcpToolCall': {
      const name = `${text(item.server)}/${text(item.tool)}`;
      return phase === 'started'
        ? [{ kind: 'tool', phase: 'call', toolId: id, name, summary: summarize(item.arguments, limits.summaryChars), inputKey: inputKey(item.arguments) }]
        : [{ kind: 'tool', phase: 'result', toolId: id, name, summary: summarize(item.arguments, limits.summaryChars), isError: item.status !== 'completed', output: out(mcpResultText(item)) }];
    }
    case 'webSearch': return phase === 'completed' ? [{ kind: 'tool', phase: 'result', toolId: id, name: 'web search', summary: brief(text(item.query)) }] : [];
    case 'contextCompaction': return phase === 'completed' ? [{ kind: 'log', text: 'The runtime compacted the conversation.' }] : [];
    default: return [];
  }
}

// One turn through the app-server, the interface Codex's own apps use. Unlike `codex exec`, it sends approval
// requests to its client, so commands, file changes and MCP tool calls that need a decision come to the person.
export async function runAppServerTurn(ctx: TurnContext, o: AppServerOptions): Promise<void> {
  const brief = (s: string) => clip(s, o.limits.summaryChars);
  const reported = new Set<string>();
  const launch = ctx.launch?.baseUrl ? { ...o.launch, args: [...o.launch.args, ...codexConfigArgs(codexProviderConfig(ctx.launch))] } : o.launch;
  const rpc = new RpcProcess(launch, ctx.root, (line) => {
    // Its own diagnostics go to stderr; only warnings and errors are worth a line in the timeline, each once.
    const m = /\b(ERROR|WARN)\b\s+\S+:\s*(.*)$/.exec(line);
    if (m && !reported.has(m[2])) { reported.add(m[2]); ctx.emit({ kind: 'log', text: clip(m[2], o.limits.outputChars) }); }
  }, { name: 'The app-server', tailChars: o.limits.outputChars, stopGraceMs: o.stopGraceMs, env: { ...o.agentEnv('codex', [ctx.launch?.keyEnv]), ...codexEnv(ctx) } });
  let threadId = '';
  let turnId: string | null = null;
  let usage: Record<string, number> | undefined;
  let updates = 0;
  let context: ContextUse | undefined;
  const fileChanges = new Map<string, { summary: string; paths: string[] }>();
  // By item id: two calls to the same server can be in flight at once.
  const mcpCalls = new Map<string, Loose>();
  const mcpStatus = new Map<string, string>();
  let initSent = false;
  const asking = new Map<string, AbortController>();
  let settle!: () => void;
  let retold: Promise<unknown> | null = null;
  const turnOver = new Promise<void>((resolve) => { settle = resolve; });

  const ask = async (requestId: unknown, tool: string, summary: string, grant?: SessionGrant, detail?: ApprovalDetail) => {
    const withdrawn = new AbortController();
    asking.set(String(requestId), withdrawn);
    try { return await ctx.requestApproval(tool, summary, withdrawn.signal, grant, detail); } finally { asking.delete(String(requestId)); }
  };
  const decision = (d: { allow: boolean; scope?: 'once' | 'session' }) => (!d.allow ? 'decline' : d.scope === 'session' ? 'acceptForSession' : 'accept');

  rpc.onRequest = async (method, params, id) => {
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        const r = commandRequest(params, brief);
        const refused = r.detail.command ? ctx.floor?.('command', r.summary, r.detail) : null;
        if (refused) return { decision: 'decline' };
        return { decision: decision(await ask(id, 'command', r.summary, r.grant, r.detail)) };
      }
      case 'item/fileChange/requestApproval': {
        const change = fileChanges.get(text(params.itemId));
        const grant = change?.paths.length ? { keys: change.paths.map((p) => `file:${p}`), covers: `further changes to ${change.paths.length === 1 ? 'this file' : 'these files'} in this session: ${brief(change.paths.join(', '))}` } : undefined;
        const summary = brief(change?.summary || text(params.reason) || 'a file change');
        if (ctx.floor?.('file change', summary, { paths: change?.paths })) return { decision: 'decline' };
        return { decision: decision(await ask(id, 'file change', summary, grant, { paths: change?.paths })) };
      }
      case 'mcpServer/elicitation/request': {
        const meta = record(params._meta);
        if (meta.codex_approval_kind === 'mcp_tool_call') {
          const server = text(params.serverName);
          const tool = text(meta.tool_name);
          const call = [...mcpCalls.values()].findLast((c) => text(c.server) === server && (!tool || text(c.tool) === tool) && (meta.tool_params === undefined || JSON.stringify(c.arguments) === JSON.stringify(meta.tool_params))) ?? {};
          // One-shot: the protocol documents no session scope for an MCP elicitation.
          const name = `${server}/${tool || text(call.tool) || 'tool'}`;
          const summary = summarize(meta.tool_params ?? call.arguments, o.limits.summaryChars);
          const detail = { input: meta.tool_params ?? call.arguments };
          const allowed = !ctx.floor?.(name, summary, detail) && (await ask(id, name, summary, undefined, detail)).allow;
          return { action: allowed ? 'accept' : 'decline', content: allowed ? {} : null, _meta: params._meta ?? null };
        }
        ctx.emit({ kind: 'log', text: `The MCP server ${text(params.serverName)} asked for input this app cannot show, so it was declined.` });
        return { action: 'decline', content: null, _meta: null };
      }
      case 'item/tool/requestUserInput':
        ctx.emit({ kind: 'log', text: 'The agent asked a question this app cannot show; it was left unanswered.' });
        return { answers: {} };
      default:
        ctx.emit({ kind: 'log', text: `The agent asked for "${method}", which this app does not support; it was refused.` });
        throw new Error(`${method} is not supported by this client.`);
    }
  };

  rpc.onNotification = (method, params) => {
    if (params.threadId !== undefined && params.threadId !== threadId) return;
    switch (method) {
      case 'turn/started': turnId ??= text(record(params.turn).id) || null; return;
      case 'item/started':
      case 'item/completed': {
        const item = record(params.item);
        if (item.type === 'fileChange') {
          const changes = (Array.isArray(item.changes) ? item.changes : []).map(record);
          fileChanges.set(text(item.id), { summary: changes.map((c) => `${text(record(c.kind).type)} ${text(c.path)}${text(record(c.kind).move_path) ? ` -> ${text(record(c.kind).move_path)}` : ''}`).join('\n'), paths: changePaths(changes) });
        }
        if (item.type === 'mcpToolCall') { if (method === 'item/started') mcpCalls.set(text(item.id), item); else mcpCalls.delete(text(item.id)); }
        // The summary may word a decision loosely, so the record goes back into the history word for word, without a model call.
        const told = item.type === 'contextCompaction' && method === 'item/completed' ? ctx.recordText?.() : null;
        if (told) retold = rpc.call('thread/inject_items', { threadId, items: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: retellAfterCompaction(told) }] }] });
        for (const event of mapAppServerItem(method === 'item/started' ? 'started' : 'completed', item, o.limits)) ctx.emit(event);
        return;
      }
      case 'serverRequest/resolved': asking.get(String(params.requestId))?.abort(); return;
      case 'mcpServer/startupStatus/updated': {
        const name = text(params.name);
        const status = text(params.status);
        if (!name || !status) return;
        mcpStatus.set(name, status);
        const error = text(params.error);
        if (initSent) ctx.emit({ kind: 'log', text: clip(`MCP connection ${name}: ${status}${error ? ` (${error})` : ''}`, o.limits.outputChars) });
        return;
      }
      case 'thread/tokenUsage/updated': {
        const last = record(record(params.tokenUsage).last);
        usage = { input_tokens: Number(last.inputTokens) || 0, cached_input_tokens: Number(last.cachedInputTokens) || 0, output_tokens: Number(last.outputTokens) || 0, reasoning_output_tokens: Number(last.reasoningOutputTokens) || 0 };
        const window = Number(record(params.tokenUsage).modelContextWindow);
        context = window > 0 ? { used: usage.input_tokens + usage.output_tokens, window } : undefined;
        ctx.reportUsage?.(`update-${++updates}`, ctx.model ?? o.model ?? undefined, usage);
        return;
      }
      case 'error': {
        const message = text(record(params.error).message) || 'The agent reported an error.';
        ctx.emit(params.willRetry ? { kind: 'log', text: clip(`Retrying after: ${message}`, o.limits.outputChars) } : { kind: 'error', message: clip(message, o.limits.outputChars) });
        return;
      }
      case 'turn/completed': {
        const turn = record(params.turn);
        if (turn.status === 'completed') ctx.emit({ kind: 'result', ok: true, subtype: 'completed', usage, ...(context ? { context } : {}) });
        else if (turn.status === 'failed') ctx.emit({ kind: 'result', ok: false, subtype: 'failed', text: clip(text(record(turn.error).message) || 'The turn failed.', o.limits.outputChars) });
        settle();
        return;
      }
      default: return;
    }
  };

  // Interrupt first, so the thread stays resumable; if the turn has not ended within the grace, end the process tree.
  const onAbort = () => {
    if (threadId && turnId) void rpc.call('turn/interrupt', { threadId, turnId }).catch(() => rpc.close());
    else rpc.close();
    setTimeout(() => rpc.close(), o.stopGraceMs).unref();
  };
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  const stopped = rpc.exited.then((why) => { throw new Error(why); });
  try {
    await openAppServer(rpc, o.clientName, o.startupTimeoutMs, stopped);
    const config = { ...(ctx.mcpServers.length ? { mcp_servers: appServerMcpConfig(ctx.mcpServers) } : {}), ...codexProviderConfig(ctx.launch), ...o.guard };
    const model = ctx.model ?? o.model;
    const never = ctx.mode === 'danger-full-access' || ctx.mode === SANDBOXED_MODE;
    const asked = { approvalPolicy: never ? 'never' : 'on-request', sandbox: ctx.mode === SANDBOXED_MODE ? 'workspace-write' : ctx.mode };
    // A permission profile replaces the sandbox mode: Codex takes one or the other, never both.
    const settings = {
      cwd: ctx.root, approvalPolicy: asked.approvalPolicy, ...(ctx.sandbox?.codex ? {} : { sandbox: asked.sandbox }),
      config: { ...config, ...ctx.sandbox?.codex?.config },
      ...(model ? { model } : {}),
    };
    const opened = await Promise.race([rpc.call(ctx.resume ? 'thread/resume' : 'thread/start', ctx.resume ? { threadId: ctx.resume, ...settings } : settings, o.startupTimeoutMs), stopped]);
    threadId = text(record(opened.thread).id);
    const effective = checkEffectiveMode(opened, asked, ctx.unattended === true);
    if (effective.problem) throw new ModeMismatchError(effective.problem);
    if (effective.unverified) ctx.emit({ kind: 'log', text: 'Codex did not report its approval policy or sandbox, so the mode could not be verified.' });
    // Only what Codex reported: a server it has said nothing about yet is not claimed to be connected.
    const mcpServers = ctx.mcpServers.map((s) => ({ name: codexServerName(s.name), status: mcpStatus.get(codexServerName(s.name)) ?? 'not reported yet' }));
    ctx.emit({ kind: 'init', providerSessionId: threadId, model: text(opened.model) || undefined, cwd: text(opened.cwd) || undefined, permissionMode: ctx.mode, ...(mcpServers.length ? { mcpServers } : {}) });
    initSent = true;
    if (ctx.signal.aborted) return;
    if (ctx.prompt === COMPACT_COMMAND) {
      if (!ctx.resume) throw new Error('There is no Codex conversation to compact yet.');
      await Promise.race([rpc.call('thread/compact/start', { threadId }), stopped]);
    } else {
      const started = await Promise.race([rpc.call('turn/start', { threadId, input: [{ type: 'text', text: ctx.prompt, text_elements: [] }], ...(ctx.effort ? { effort: ctx.effort } : {}) }), stopped]);
      turnId ??= text(record(started.turn).id) || null;
    }
    await Promise.race([turnOver, stopped]);
    if (retold) await Promise.race([retold, stopped]).catch((e: Error) => ctx.emit({ kind: 'error', message: clip(`ERZA could not put the handoff record back after the compaction: ${e.message}`, o.limits.outputChars) }));
  } finally {
    ctx.signal.removeEventListener('abort', onAbort);
    for (const withdrawn of asking.values()) withdrawn.abort();
    stopped.catch(() => {});
    rpc.close();
  }
}
