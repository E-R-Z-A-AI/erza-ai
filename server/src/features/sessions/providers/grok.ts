import type { AgentEnv } from './agent-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ProviderDescriptor, SessionEventBody } from '../../../../../contracts/api.ts';
import { clip, inputKey, summarize, type EventLimits } from '../events.ts';
import { cliCommand } from '../../../shared/cli-binary.ts';
import { runCliProcess } from './cli-run.ts';
import { grokDenyRules, grokShellAllowed } from './grok-rules.ts';
import { record, text, type Loose } from './stdio-rpc.ts';
import type { ModelList, ProviderAdapter, TurnContext } from './types.ts';

const MODES = ['plan', 'acceptEdits'] as const;
const FILE_KINDS = new Set(['edit', 'delete', 'move']);

export const GROK_DESCRIPTOR: ProviderDescriptor = {
  id: 'grok',
  name: 'Grok Build',
  modes: [
    { value: 'plan', label: 'Plan mode, read-only', note: 'Grok reads and searches the project and edits nothing but its own plan file.' },
    { value: 'acceptEdits', label: 'Edit files in the project', note: 'Grok may edit files without asking. It has no shell, no web tools and cannot write to protected places.' },
  ],
  defaultMode: 'plan',
  capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false, mcp: false, skillAllowlist: false, mcpOnlyProject: false },
  notes: [
    "Runs xAI's Grok Build (grok -p, streaming-json) headless in the project root with your own grok login or XAI_API_KEY.",
    'A headless run cannot ask, so ERZA never passes always-approve or --yolo and refuses any mode that is not listed. Grok hooks fail open, so ERZA does not rely on them: its limits are deny rules on the command line, and deny beats any allow rule of yours.',
    'With ACC_GROK_SANDBOX set to workspace or strict on Linux or macOS the shell is allowed inside that sandbox (not git push, curl, wget, ssh, scp, sftp or nc); otherwise the rules remove it. The rules also remove the web tools, refuse edits to protected places and reads of ERZA\'s data folder. Whether Grok applies these path rules to every spelling of a path has not been measured here.',
    "ERZA's MCP connections are not passed on. The project's own .grok settings and hooks do not load, because ERZA never trusts the folder for Grok.",
    'The effort levels are low, medium, high and xhigh, and a model without effort support ignores the setting. Cost is reported when xAI reports it, for an API key.',
  ],
  notice: null,
  study: { mode: 'plan', enforced: true, limit: "Plan mode holds every edit but Grok's plan file, and nothing else is writable without asking, which a headless run cannot do. Your own ~/.grok settings still apply." },
};

const asNumber = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function grokParser(limits: EventLimits): (line: Loose) => SessionEventBody[] {
  const calls = new Map<string, { name: string; paths: string[]; kind: string }>();
  let said = '';
  const flush = (): SessionEventBody[] => { const t = said; said = ''; return t.trim() ? [{ kind: 'text', text: t }] : []; };
  const located = (e: Loose): string[] => (Array.isArray(e.locations) ? e.locations : []).map((l) => text(record(l).path)).filter(Boolean);
  const outputOf = (e: Loose): string => {
    const items = (Array.isArray(e.content) ? e.content : []).map(record).map((c) => text(record(c.content).text)).filter(Boolean).join('\n');
    return items || (e.rawOutput === undefined ? '' : JSON.stringify(e.rawOutput));
  };
  return (e) => {
    switch (e.type) {
      case 'text': said += text(e.data); return [];
      case 'tool_call': {
        const id = text(e.toolCallId);
        const entry = { name: text(e.toolName) || text(e.title) || 'tool', paths: located(e), kind: text(e.kind) };
        calls.set(id, entry);
        return [...flush(), { kind: 'tool', phase: 'call', toolId: id, name: entry.name, summary: summarize(e.rawInput ?? e.title, limits.summaryChars), inputKey: inputKey(e.rawInput), ...(FILE_KINDS.has(entry.kind) && entry.paths.length ? { paths: entry.paths } : {}) }];
      }
      case 'tool_call_update': {
        const id = text(e.toolCallId);
        if (e.status !== 'completed' && e.status !== 'failed') return [];
        const entry = calls.get(id) ?? { name: 'tool', paths: [], kind: '' };
        return [{ kind: 'tool', phase: 'result', toolId: id, name: entry.name, summary: '', isError: e.status === 'failed', output: clip(outputOf(e), limits.outputChars) }];
      }
      case 'error': return [{ kind: 'error', message: clip(text(e.message), limits.outputChars) }];
      case 'end': {
        const u = record(e.usage);
        const fresh = asNumber(u.input_tokens) ?? 0;
        const cached = asNumber(u.cache_read_input_tokens) ?? 0;
        const written = asNumber(u.cache_creation_input_tokens) ?? 0;
        const output = asNumber(u.output_tokens);
        const usage: Record<string, number> | undefined = asNumber(u.input_tokens) === null && output === null ? undefined : { input_tokens: fresh + cached + written, cached_input_tokens: cached, output_tokens: output ?? 0 };
        const stop = text(e.stopReason);
        const cost = asNumber(e.total_cost_usd);
        const turns = asNumber(e.num_turns);
        const models = Object.keys(record(e.modelUsage));
        return [...flush(), {
          kind: 'result', ok: stop === 'end_turn', subtype: stop || 'unknown', ...(turns === null ? {} : { turns }), ...(cost === null ? {} : { costUsd: cost }),
          ...(usage ? { usage } : {}), ...(models.length ? { models } : {}), ...(stop === 'end_turn' ? {} : { text: `Grok stopped: ${stop || 'no reason given'}.` }),
        }];
      }
      default: return [];
    }
  };
}

export interface GrokTurn { model: string | null; promptFile: string; sessionId: string; denyRules: string[]; allowRules?: string[]; sandbox: string }

export function grokArgs(ctx: Pick<TurnContext, 'mode' | 'study' | 'resume' | 'effort'>, t: GrokTurn): string[] {
  const mode = ctx.study ? 'plan' : ctx.mode;
  if (!(MODES as readonly string[]).includes(mode)) throw new Error(`Grok has no mode "${mode}" here. ERZA runs it only in ${MODES.join(' or ')}: a headless run cannot ask, so always-approve is refused.`);
  return [
    '--prompt-file', t.promptFile, '--output-format', 'streaming-json', '--permission-mode', mode, '--no-auto-update', '--disable-web-search',
    ...t.denyRules.flatMap((r) => ['--deny', r]), ...(t.allowRules ?? []).flatMap((r) => ['--allow', r]),
    ...(t.model ? ['--model', t.model] : []), ...(ctx.effort ? ['--reasoning-effort', ctx.effort] : []), ...(t.sandbox ? ['--sandbox', t.sandbox] : []),
    ...(ctx.resume ? ['--resume', ctx.resume] : ['--session-id', t.sessionId]),
  ];
}

export interface GrokOptions {
  executable: () => string | null;
  model: string | null;
  limits: EventLimits;
  agentEnv: AgentEnv;
  models: () => Promise<ModelList>;
  runDir: string;
  sandbox: string;
  protectedPaths: string[];
  writeOnly: string[];
  dataDir: string;
}

async function runGrokTurn(ctx: TurnContext, o: GrokOptions): Promise<void> {
  const exe = o.executable();
  if (!exe) throw new Error('Grok Build was not found: npm install -g @xai-official/grok, put grok on PATH, or set ACC_GROK_PATH.');
  if (ctx.mcpServers.length) ctx.emit({ kind: 'log', text: "Grok runs without ERZA's MCP connections: a headless run cannot ask about their tools." });
  fs.mkdirSync(o.runDir, { recursive: true });
  const dir = fs.mkdtempSync(path.join(o.runDir, 'grok-'));
  try {
    const promptFile = path.join(dir, 'prompt.txt');
    fs.writeFileSync(promptFile, ctx.prompt);
    const sessionId = ctx.resume ?? randomUUID();
    const shell = grokShellAllowed(o.sandbox, ctx.study);
    if (o.sandbox && !shell && !ctx.study) ctx.emit({ kind: 'log', text: 'The shell stays denied: it is offered only in the workspace or strict sandbox profile on Linux or macOS.' });
    const args = grokArgs(ctx, { model: ctx.model ?? o.model, promptFile, sessionId, denyRules: grokDenyRules(o.protectedPaths, o.dataDir, shell, o.writeOnly), allowRules: shell ? ['Bash'] : [], sandbox: o.sandbox });
    ctx.emit({ kind: 'init', providerSessionId: sessionId, cwd: ctx.root, permissionMode: ctx.study ? 'plan' : ctx.mode });
    await runCliProcess(ctx, { ...cliCommand(exe, args), cwd: ctx.root, env: { ...o.agentEnv('grok'), ...ctx.env } }, grokParser(o.limits), 'Grok Build', o.limits.outputChars);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export function createGrokProvider(options: GrokOptions): ProviderAdapter {
  return {
    descriptor: GROK_DESCRIPTOR,
    needsProgram: true,
    bundledLabel: 'not bundled: install @xai-official/grok',
    signInHint: "Run 'grok login' in a terminal once (or set XAI_API_KEY), then try again.",
    executable: options.executable,
    runTurn: (ctx) => runGrokTurn(ctx, options),
    listModels: options.models,
  };
}
