import type { AgentEnv } from './agent-env.ts';
import type { ProviderDescriptor, SessionEventBody } from '../../../../../contracts/api.ts';
import { COMPACT_COMMAND } from '../handoff.ts';
import { retellTurn } from '../handoff-record.ts';
import { clip, inputKey, summarize, type EventLimits } from '../events.ts';
import { agyModeUnsafe, readAgySettings } from './agy-settings.ts';
import { cliCommand } from '../../../shared/cli-binary.ts';
import { runCliProcess } from './cli-run.ts';
import { record, text, type Loose } from './stdio-rpc.ts';
import type { ModelList, ProviderAdapter, TurnContext } from './types.ts';

const MODES = ['plan'] as const;
const RETIRED_MODES = ['accept-edits'];
const PATH_KEYS = ['AbsolutePath', 'TargetFile', 'file_path', 'path'];

export const AGY_DESCRIPTOR: ProviderDescriptor = {
  id: 'agy',
  name: 'Antigravity CLI',
  modes: [
    { value: 'plan', label: 'Plan mode', note: 'Antigravity drafts a plan. Antigravity only plans here: ERZA cannot check its file edits.', unchecked: 'Plan mode: Antigravity may still run commands; ERZA cannot check them.' },
  ],
  defaultMode: 'plan',
  capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false, mcp: false, skillAllowlist: false, mcpOnlyProject: false, compact: true },
  notes: [
    "Runs Google's Antigravity CLI (agy), the successor to Gemini CLI, headless with a JSON event stream, in the project root with your own sign-in.",
    'agy takes its permission rules from your own ~/.gemini/antigravity-cli/settings.json and a per-run --settings, but its stream does not say which rules it applied and it has no hook ERZA can rely on. So ERZA cannot confirm a rule held or apply its own floor to it: in plan mode it may still run commands.',
    'It fails closed instead: it starts agy only in plan mode, never with --dangerously-skip-permissions or auto, reads your settings first and refuses the run when they approve tools or commands without asking, and stops the run if agy reports such a mode.',
    'Without a way to ask, a command or web request that needs approval is soft-denied by agy; this was taken from its documentation and has not been run here. Protected places and ERZA\'s data folder are not guarded beyond that.',
    "Compact runs agy's own /compact command, checked once against agy 1.5.16: it wrote a checkpoint step.",
    "ERZA's MCP connections are not passed on. Cost is not reported; token counts are kept. Models are the ones listed by `agy models`, added with ACC_AGY_MODELS.",
  ],
  notice: null,
  study: { mode: 'plan', enforced: false, limit: 'Antigravity may still run commands in plan mode, and ERZA cannot check them or stop your own settings, workspace rules or trusted-workspace entries from allowing more. Auto never picks it for study or review work.' },
};

const unwrap = (e: Loose): Loose => record(e[text(e.event)] ?? e);

export function agyParser(limits: EventLimits, onUnsafe: (mode: string) => void = () => {}): (line: Loose) => SessionEventBody[] {
  const called = new Set<number>();
  let opened = false;
  let said = '';
  const flush = (): SessionEventBody[] => { const t = said; said = ''; return t.trim() ? [{ kind: 'text', text: t }] : []; };
  return (e) => {
    const p = unwrap(e);
    switch (e.event) {
      case 'init': { const mode = text(p.permission_mode); if (agyModeUnsafe(mode)) onUnsafe(mode); return []; }
      case 'step_update': {
        const out: SessionEventBody[] = [];
        if (!opened && text(p.conversation_id)) { opened = true; out.push({ kind: 'init', providerSessionId: text(p.conversation_id) }); }
        if (p.step_type === 'agent_response') { said += text(p.text_delta); return out; }
        if (p.step_type !== 'tool') return out;
        const info = record(p.tool_info);
        const name = text(p.tool_name) || text(info.name) || 'tool';
        const index = typeof p.step_index === 'number' ? p.step_index : -1;
        const given = record(info.parameters);
        const file = PATH_KEYS.map((k) => text(given[k])).find(Boolean);
        if (!called.has(index)) {
          called.add(index);
          out.push(...flush(), { kind: 'tool', phase: 'call', toolId: String(index), name, summary: summarize(Object.keys(given).length ? given : name, limits.summaryChars), inputKey: inputKey(given), ...(file ? { paths: [file] } : {}) });
        }
        if (p.state === 'DONE') {
          const failure = record(info.error);
          out.push({ kind: 'tool', phase: 'result', toolId: String(index), name, summary: '', isError: Object.keys(failure).length > 0, output: clip(text(info.output) || text(failure.message), limits.outputChars) });
        }
        return out;
      }
      case 'result': {
        const u = record(p.usage);
        const usage: Record<string, number> = {};
        for (const [from, to] of [['input_tokens', 'input_tokens'], ['output_tokens', 'output_tokens'], ['cache_read_tokens', 'cached_input_tokens']] as const) if (typeof u[from] === 'number') usage[to] = u[from] as number;
        const ok = p.status === 'SUCCESS';
        const failure = typeof p.error === 'string' ? p.error : text(record(p.error).message);
        const shown = said.trim() ? flush() : text(p.response) ? [{ kind: 'text' as const, text: text(p.response) }] : [];
        return [...shown, {
          kind: 'result', ok, subtype: text(p.status).toLowerCase() || 'unknown', ...(typeof p.num_turns === 'number' ? { turns: p.num_turns } : {}),
          ...(typeof p.duration_seconds === 'number' ? { durationMs: Math.round(p.duration_seconds * 1000) } : {}), ...(Object.keys(usage).length ? { usage } : {}), ...(failure ? { text: clip(failure, limits.outputChars) } : {}),
        }];
      }
      default: return [];
    }
  };
}

export function agyArgs(ctx: Pick<TurnContext, 'mode' | 'study' | 'resume' | 'effort'>, o: { model: string | null; sandbox: boolean }): string[] {
  const mode = ctx.study || RETIRED_MODES.includes(ctx.mode) ? 'plan' : ctx.mode;
  if (!(MODES as readonly string[]).includes(mode)) throw new Error(`Antigravity CLI has no mode "${mode}" here. ERZA runs it only in ${MODES.join(' or ')}: a headless run cannot ask, so auto and --dangerously-skip-permissions are refused.`);
  return [
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', mode,
    ...(o.model ? ['--model', o.model] : []), ...(ctx.effort ? ['--effort', ctx.effort] : []), ...(ctx.resume ? ['--conversation', ctx.resume] : []), ...(o.sandbox ? ['--sandbox'] : []),
  ];
}

export interface AgyOptions {
  executable: () => string | null;
  model: string | null;
  limits: EventLimits;
  agentEnv: AgentEnv;
  models: () => Promise<ModelList>;
  sandbox: boolean;
  settingsFile: string;
}

async function runAgyTurn(ctx: TurnContext, o: AgyOptions): Promise<void> {
  const exe = o.executable();
  if (!exe) throw new Error('Antigravity CLI (agy) was not found: install it from antigravity.google, put agy on PATH, or set ACC_AGY_PATH.');
  const { problem } = readAgySettings(o.settingsFile);
  if (problem) throw new Error(`ERZA did not start Antigravity CLI: ${problem}. A headless run cannot ask and ERZA cannot give it its own rules, so change that in ${o.settingsFile} first.`);
  if (ctx.mcpServers.length) ctx.emit({ kind: 'log', text: "Antigravity CLI runs without ERZA's MCP connections: a headless run cannot ask about their tools." });
  const args = agyArgs(ctx, { model: ctx.model ?? o.model, sandbox: o.sandbox });
  if (!ctx.study && RETIRED_MODES.includes(ctx.mode)) ctx.emit({ kind: 'log', text: `Antigravity only plans here: ERZA cannot check its file edits. The session's ${ctx.mode} choice runs in plan mode.` });
  const seen: { mode: string | null } = { mode: null };
  const stop = new AbortController();
  const signal = AbortSignal.any([ctx.signal, stop.signal]);
  const compacting = ctx.prompt === COMPACT_COMMAND;
  if (compacting && !ctx.resume) throw new Error('There is no Antigravity conversation to compact yet.');
  const told = compacting ? ctx.recordText?.() : null;
  const read = agyParser(o.limits, (mode) => { seen.mode = mode; stop.abort(); });
  let answered = false;
  let labelled = false;
  // The second turn only tells the record: its steps still reach the guards, but its reply and result are not shown.
  const parse: typeof read = told ? (line) => {
    const events = read(line);
    if (!answered) { answered = events.some((ev) => ev.kind === 'result'); return events; }
    const kept = events.filter((ev) => ev.kind !== 'text' && ev.kind !== 'result');
    if (labelled || !kept.length) return kept;
    labelled = true;
    return [{ kind: 'log', text: 'The steps after this come from the turn that told the agent the handoff record again.' }, ...kept];
  } : read;
  await runCliProcess({ signal, emit: ctx.emit }, { ...cliCommand(exe, args), cwd: ctx.root, env: { ...o.agentEnv('agy'), ...ctx.env }, stdin: [ctx.prompt, ...(told ? [retellTurn(told)] : [])].map((content) => `${JSON.stringify({ event: 'user', message: { content } })}\n`).join('') }, parse, 'Antigravity CLI', o.limits.outputChars);
  if (seen.mode !== null) {
    ctx.emit({ kind: 'error', message: `Antigravity CLI reported the permission mode "${seen.mode}", which approves tools by itself, so ERZA stopped it.` });
    ctx.emit({ kind: 'result', ok: false, subtype: 'refused', text: 'Stopped: the run was not in a mode that asks.' });
  }
}

export function createAgyProvider(options: AgyOptions): ProviderAdapter {
  return {
    descriptor: AGY_DESCRIPTOR,
    needsProgram: true,
    bundledLabel: 'not bundled: install Antigravity CLI from antigravity.google',
    signInHint: "Run 'agy' in a terminal once and sign in, then try again.",
    executable: options.executable,
    runTurn: (ctx) => runAgyTurn(ctx, options),
    listModels: options.models,
  };
}
