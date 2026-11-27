import type { AgentEnv } from './agent-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import type { ProviderDescriptor, SessionEventBody } from '../../../../../contracts/api.ts';
import { clip, inputKey, summarize, type EventLimits } from '../events.ts';
import { cliCommand } from '../../../shared/cli-binary.ts';
import { runCliProcess } from './cli-run.ts';
import { shellChoice } from './sandbox-shell.ts';
import { geminiPolicy, geminiSystemSettings, type GeminiFloor } from './gemini-policy.ts';
import { record, text, type Loose } from './stdio-rpc.ts';
import type { ModelList, ProviderAdapter, TurnContext } from './types.ts';

const MODES = ['plan', 'auto_edit'] as const;
const FILE_TOOLS = new Set(['write_file', 'replace']);
const SYSTEM_SETTINGS_ENV = 'GEMINI_CLI_SYSTEM_SETTINGS_PATH';

export const GEMINI_DESCRIPTOR: ProviderDescriptor = {
  id: 'gemini',
  name: 'Gemini CLI',
  modes: [
    { value: 'plan', label: 'Plan mode, read-only', note: 'Gemini CLI reads and searches the project and cannot change it.' },
    { value: 'auto_edit', label: 'Edit files in the project', note: 'Gemini CLI may edit files without asking. It has no shell, no web tools and cannot write to protected places. A folder Gemini CLI does not trust keeps it in read-only plan mode.' },
  ],
  defaultMode: 'plan',
  capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false, mcp: false, skillAllowlist: false, mcpOnlyProject: false },
  notes: [
    "Runs Gemini CLI headless in the project root with your own Gemini CLI sign-in or GEMINI_API_KEY; it prints one JSON event per line.",
    'A headless run cannot ask, so ERZA never starts it in Gemini CLI\'s yolo mode and refuses any mode that is not listed. ERZA\'s own approvals and its never-allowed floor are not in the loop: they are applied as an admin policy that outranks yours.',
    'The policy removes the shell and the web tools, refuses writes to protected places and reads of ERZA\'s data folder, and disables yolo and "always allow" for the run. Your own Gemini settings and extensions do not apply.',
    "ERZA's MCP connections are not passed on, and Gemini CLI reports no hook activity. The project's own .gemini settings, hooks and MCP servers load only when it is trusted and, for a run nobody watches, its what-runs review is accepted.",
    'With ACC_GEMINI_SANDBOX on and Docker answering, the shell is allowed inside the container (not git push, curl, wget, ssh, scp, sftp or nc); otherwise it stays denied. Gemini CLI has no effort setting here and reports no cost; its token counts are kept. Google moved Gemini CLI users to Antigravity CLI in 2026: Gemini CLI keeps working with a paid Gemini API key.',
  ],
  notice: null,
  study: { mode: 'plan', enforced: false, limit: "Plan mode is read-only and the project's own settings are not trusted for the run, but ERZA cannot turn off settings in a folder you already trusted in Gemini CLI." },
};

// Gemini CLI streams assistant text in deltas; they are joined and shown when a tool call or the end of the turn closes them.
export function geminiParser(limits: EventLimits): (line: Loose) => SessionEventBody[] {
  const names = new Map<string, string>();
  let said = '';
  const flush = (): SessionEventBody[] => { const t = said; said = ''; return t.trim() ? [{ kind: 'text', text: t }] : []; };
  return (e) => {
    switch (e.type) {
      case 'init': return [{ kind: 'init', providerSessionId: text(e.session_id), ...(text(e.model) ? { model: text(e.model) } : {}) }];
      case 'message':
        if (e.role === 'assistant') said += text(e.content);
        return [];
      case 'tool_use': {
        const name = text(e.tool_name);
        const id = text(e.tool_id);
        names.set(id, name);
        const given = record(e.parameters);
        const file = FILE_TOOLS.has(name) && text(given.file_path) ? { paths: [text(given.file_path)] } : {};
        return [...flush(), { kind: 'tool', phase: 'call', toolId: id, name, summary: summarize(given, limits.summaryChars), inputKey: inputKey(given), ...file }];
      }
      case 'tool_result': {
        const id = text(e.tool_id);
        const failed = e.status === 'error';
        return [{ kind: 'tool', phase: 'result', toolId: id, name: names.get(id) ?? 'tool', summary: '', isError: failed, output: clip(text(e.output) || text(record(e.error).message), limits.outputChars) }];
      }
      case 'error': return e.severity === 'error' ? [{ kind: 'error', message: clip(text(e.message), limits.outputChars) }] : [{ kind: 'log', text: clip(text(e.message), limits.outputChars) }];
      case 'result': {
        const stats = record(e.stats);
        const usage: Record<string, number> = {};
        for (const [from, to] of [['input_tokens', 'input_tokens'], ['output_tokens', 'output_tokens'], ['cached', 'cached_input_tokens']] as const) if (typeof stats[from] === 'number') usage[to] = stats[from] as number;
        const ok = e.status === 'success';
        const failure = text(record(e.error).message);
        return [...flush(), { kind: 'result', ok, subtype: ok ? 'success' : text(record(e.error).type) || 'error', ...(typeof stats.duration_ms === 'number' ? { durationMs: stats.duration_ms } : {}), ...(Object.keys(usage).length ? { usage } : {}), ...(failure ? { text: clip(failure, limits.outputChars) } : {}) }];
      }
      default: return [];
    }
  };
}

export function geminiArgs(ctx: Pick<TurnContext, 'mode' | 'study' | 'resume' | 'unattended' | 'projectSettings'>, o: { model: string | null; policyFile: string; sandbox: boolean }): string[] {
  const mode = ctx.study ? 'plan' : ctx.mode;
  if (!(MODES as readonly string[]).includes(mode)) throw new Error(`Gemini CLI has no mode "${mode}" here. ERZA runs it only in ${MODES.join(' or ')}: a headless run cannot ask, so an auto-approve mode is refused.`);
  const trusted = !ctx.study && (!ctx.unattended || ctx.projectSettings === true);
  return [
    '--approval-mode', mode, '--output-format', 'stream-json', '--extensions', 'none', '--admin-policy', o.policyFile,
    ...(o.model ? ['--model', o.model] : []), ...(ctx.resume ? ['--resume', ctx.resume] : []), ...(o.sandbox ? ['--sandbox'] : []), ...(trusted ? ['--skip-trust'] : []),
  ];
}

export interface GeminiOptions {
  executable: () => string | null;
  model: string | null;
  limits: EventLimits;
  models: () => Promise<ModelList>;
  runDir: string;
  sandbox: boolean;
  dockerHealthy: () => Promise<boolean>;
  floor: GeminiFloor;
  agentEnv: AgentEnv;
}

async function runGeminiTurn(ctx: TurnContext, o: GeminiOptions): Promise<void> {
  const exe = o.executable();
  if (!exe) throw new Error('Gemini CLI was not found: npm install -g @google/gemini-cli, put it on PATH, or set ACC_GEMINI_PATH.');
  if (ctx.mcpServers.length) ctx.emit({ kind: 'log', text: "Gemini CLI runs without ERZA's MCP connections: a headless run cannot ask about their tools." });
  fs.mkdirSync(o.runDir, { recursive: true });
  const dir = fs.mkdtempSync(path.join(o.runDir, 'gemini-'));
  try {
    const policyFile = path.join(dir, 'policy.toml');
    const settingsFile = path.join(dir, 'settings.json');
    const choice = shellChoice({ requested: o.sandbox, study: ctx.study, dockerOk: o.sandbox && await o.dockerHealthy(), policyReachable: process.platform !== 'win32' });
    if (choice.note) ctx.emit({ kind: 'log', text: choice.note });
    fs.writeFileSync(policyFile, geminiPolicy(o.floor, choice.shell));
    fs.writeFileSync(settingsFile, JSON.stringify(geminiSystemSettings(choice.shell)));
    const args = geminiArgs(ctx, { model: ctx.model ?? o.model, policyFile, sandbox: choice.sandbox });
    // The container starts the CLI again inside itself: it needs the policy and settings files mounted and named there too.
    const inside = choice.sandbox ? { SANDBOX_MOUNTS: `${dir}:${dir}:ro`, SANDBOX_ENV: `${SYSTEM_SETTINGS_ENV}=${settingsFile}` } : {};
    const launch = cliCommand(exe, args);
    await runCliProcess(ctx, { ...launch, cwd: ctx.root, env: { ...o.agentEnv('gemini'), ...ctx.env, ...inside, [SYSTEM_SETTINGS_ENV]: settingsFile }, stdin: ctx.prompt }, geminiParser(o.limits), 'Gemini CLI', o.limits.outputChars);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export function createGeminiProvider(options: GeminiOptions): ProviderAdapter {
  return {
    descriptor: GEMINI_DESCRIPTOR,
    needsProgram: true,
    bundledLabel: 'not bundled: install @google/gemini-cli',
    signInHint: "Run 'gemini' in a terminal once and sign in, or set GEMINI_API_KEY, then try again.",
    executable: options.executable,
    runTurn: (ctx) => runGeminiTurn(ctx, options),
    listModels: options.models,
  };
}
