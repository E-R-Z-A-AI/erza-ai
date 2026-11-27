import type { AgentEnv } from './agent-env.ts';
import type { ProviderDescriptor, SessionEventBody } from '../../../../../contracts/api.ts';
import { COMPACT_COMMAND } from '../handoff.ts';
import { retellTurn } from '../handoff-record.ts';
import { acpCommandTracker, type AcpCommandLimits } from './acp-commands.ts';
import { clip, inputKey, summarize, type EventLimits } from '../events.ts';
import { record, RpcProcess, text, type Loose } from './stdio-rpc.ts';
import type { ApprovalDetail, McpLaunch, ProviderAdapter, TurnContext } from './types.ts';

// Agent Client Protocol, the client side over stdio: https://agentclientprotocol.com/protocol/overview
const PROTOCOL_VERSION = 1;

const DESCRIPTOR: ProviderDescriptor = {
  id: 'acp',
  name: 'ACP agent',
  modes: [{ value: 'default', label: "The agent's own mode", note: 'The agent works in its own default mode; every tool call it asks permission for comes here.' }],
  defaultMode: 'default',
  capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true, skillAllowlist: false, mcpOnlyProject: false },
  notes: [
    'Runs an agent that speaks the Agent Client Protocol, started with the command its profile names, in the project root.',
    'Each tool call the agent asks permission for comes here and is allowed once at most; the agent may also run tools it does not ask about.',
    'The agent names the kind of each call itself, so the kind is shown as a label only and every call is treated at the external tier.',
    'The project\'s MCP connections are passed to the agent where it accepts their transport; it may keep servers of its own as well.',
    'A later turn reloads the conversation only when the agent supports loading a session; otherwise it starts a new one and says so.',
    'The protocol carries no step or spending limit, so a run nobody watches is stopped by ERZA\'s time limit alone.',
  ],
  notice: null,
  study: { mode: null, enforced: false, limit: 'Every permission the agent asks for is refused and no MCP server is passed. ERZA cannot stop what the agent does without asking, and the protocol has no way to keep it from loading the settings of the project.' },
};

const FILE_KINDS = new Set(['edit', 'delete', 'move']);

const pairs = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => ({ name, value }));

export function acpMcpServer(s: McpLaunch): Loose {
  return s.transport === 'stdio'
    ? { name: s.name, command: s.command, args: s.args, env: pairs(s.env) }
    : { type: s.transport, name: s.name, url: s.url, headers: pairs(s.headers) };
}

interface ToolState { title: string; kind: string; rawInput: unknown; paths: string[]; done: boolean }

// Single quotes: inside double quotes the lexer reads \" and `" as an escaped quote, so a word could swallow the next ones.
const quoted = (w: string) => (w === '' || /[\s"'`\\]/.test(w) ? `'${w.replace(/'/g, `'"'"'`)}'` : w);

// The command and paths an agent names for a call, read whatever kind it gives the call, since the kind is its own label.
export function acpDetail(s: Pick<ToolState, 'rawInput' | 'paths'>): ApprovalDetail {
  const raw = record(s.rawInput).command;
  const command = typeof raw === 'string' ? raw : Array.isArray(raw) && raw.length && raw.every((w) => typeof w === 'string') ? raw.map(quoted).join(' ') : '';
  if (!command && !s.paths.length) return { opaque: true };
  return { ...(command ? { command } : {}), ...(s.paths.length ? { paths: s.paths } : {}) };
}

function contentText(content: unknown): string {
  return (Array.isArray(content) ? content : []).map(record).map((c) => {
    if (c.type === 'content') return text(record(c.content).text);
    if (c.type === 'diff') return `diff ${text(c.path)}`;
    return '';
  }).filter(Boolean).join('\n');
}

function merge(state: ToolState | undefined, u: Loose): ToolState {
  const s = state ?? { title: '', kind: '', rawInput: undefined, paths: [], done: false };
  if (typeof u.title === 'string') s.title = u.title;
  if (typeof u.kind === 'string') s.kind = u.kind;
  if (u.rawInput !== undefined) s.rawInput = u.rawInput;
  const located = (Array.isArray(u.locations) ? u.locations : []).map((l) => text(record(l).path));
  const diffed = (Array.isArray(u.content) ? u.content : []).map(record).filter((c) => c.type === 'diff').map((c) => text(c.path));
  for (const p of [...located, ...diffed]) if (p && !s.paths.includes(p)) s.paths.push(p);
  return s;
}

export interface AcpOptions { limits: EventLimits; agentEnv: AgentEnv; startupTimeoutMs: number; stopGraceMs: number; clientName: string; commands: AcpCommandLimits }

export async function runAcpTurn(ctx: TurnContext, o: AcpOptions): Promise<void> {
  const command = ctx.launch?.command;
  if (!command) throw new Error('This session has no ACP agent to start: choose an agent profile that names its command.');
  const brief = (s: string) => clip(s, o.limits.summaryChars);
  const rpc = new RpcProcess({ command, args: ctx.launch?.args ?? [] }, ctx.root, () => {}, { name: 'The ACP agent', jsonrpc: true, tailChars: o.limits.outputChars, stopGraceMs: o.stopGraceMs, env: { ...o.agentEnv('acp', ctx.launch?.envNames), ...ctx.env } });
  const tools = new Map<string, ToolState>();
  const asking = new Map<string, AbortController>();
  let sessionId = '';
  let replaying = false;
  let said = '';
  let plan: Loose[] = [];
  const flush = () => { if (said.trim()) ctx.emit({ kind: 'text', text: said }); said = ''; };
  const finish = (id: string, s: ToolState, u: Loose) => {
    if (s.done || (u.status !== 'completed' && u.status !== 'failed')) return;
    s.done = true;
    const output = contentText(u.content) || (u.rawOutput !== undefined ? JSON.stringify(u.rawOutput) : '');
    const paths = FILE_KINDS.has(s.kind) && s.paths.length ? { paths: s.paths } : {};
    ctx.emit({ kind: 'tool', phase: 'result', toolId: id, name: s.title || s.kind || 'tool', summary: summarize(s.rawInput ?? s.title, o.limits.summaryChars), isError: u.status === 'failed', output: clip(output, o.limits.outputChars), ...paths });
  };

  const commands = acpCommandTracker((names) => ctx.advertiseCommands?.(names), o.commands);
  rpc.onNotification = (method, params) => {
    if (method !== 'session/update') return;
    commands.see(params);
    if (replaying || text(params.sessionId) !== sessionId) return;
    const u = record(params.update);
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': said += text(record(u.content).text); return;
      case 'tool_call': {
        flush();
        const id = text(u.toolCallId);
        const s = merge(undefined, u);
        tools.set(id, s);
        const paths = FILE_KINDS.has(s.kind) && s.paths.length ? { paths: s.paths } : {};
        const event: SessionEventBody = { kind: 'tool', phase: 'call', toolId: id, name: s.title || s.kind || 'tool', summary: summarize(s.rawInput ?? s.title, o.limits.summaryChars), inputKey: inputKey(s.rawInput), ...paths };
        ctx.emit(event);
        finish(id, s, u);
        return;
      }
      case 'tool_call_update': {
        const id = text(u.toolCallId);
        const s = merge(tools.get(id), u);
        tools.set(id, s);
        finish(id, s, u);
        return;
      }
      case 'plan': plan = (Array.isArray(u.entries) ? u.entries : []).map(record); return;
      default: return;
    }
  };

  rpc.onRequest = async (method, params, requestId) => {
    if (method !== 'session/request_permission') {
      ctx.emit({ kind: 'log', text: `The agent asked for "${method}", which this app does not offer; it was refused.` });
      throw new Error(`${method} is not supported by this client.`);
    }
    const call = record(params.toolCall);
    const id = text(call.toolCallId);
    const s = merge(tools.get(id), call);
    tools.set(id, s);
    const options = (Array.isArray(params.options) ? params.options : []).map(record);
    const cancelled = { outcome: { outcome: 'cancelled' } };
    if (ctx.signal.aborted) return cancelled;
    if (ctx.study) { const refuse = options.find((x) => x.kind === 'reject_once') ?? options.find((x) => x.kind === 'reject_always'); return refuse ? { outcome: { outcome: 'selected', optionId: text(refuse.optionId) } } : cancelled; }
    const withdrawn = new AbortController();
    asking.set(String(requestId), withdrawn);
    let allow: boolean;
    try {
      // The agent names its own kind and the host cannot check it, so the kind is a label and every call takes the highest tier.
      const tool = `acp ${s.kind || 'tool'}`;
      const summary = brief(s.title || summarize(s.rawInput, o.limits.summaryChars));
      const detail = acpDetail(s);
      allow = ctx.floor?.(tool, summary, detail) ? false : (await ctx.requestApproval(tool, summary, withdrawn.signal, undefined, detail)).allow;
    } finally { asking.delete(String(requestId)); }
    if (ctx.signal.aborted) return cancelled;
    // Never an allow_always: the person allowed this call, not every later one the agent would remember.
    const chosen = allow ? options.find((x) => x.kind === 'allow_once') : options.find((x) => x.kind === 'reject_once') ?? options.find((x) => x.kind === 'reject_always');
    return chosen ? { outcome: { outcome: 'selected', optionId: text(chosen.optionId) } } : cancelled;
  };

  // Pending permission requests are answered as cancelled, then the agent ends the prompt with stopReason "cancelled".
  const onAbort = () => {
    for (const withdrawn of asking.values()) withdrawn.abort();
    if (sessionId) rpc.notify('session/cancel', { sessionId });
    else rpc.close();
    setTimeout(() => rpc.close(), o.stopGraceMs).unref();
  };
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  const stopped = rpc.exited.then((why): never => { throw new Error(why); });
  const ask = (m: string, params: unknown, timeoutMs?: number) => Promise.race([rpc.call(m, params, timeoutMs), stopped]);
  try {
    const init = await ask('initialize', { protocolVersion: PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: o.clientName, title: o.clientName, version: '1' } }, o.startupTimeoutMs);
    if (init.protocolVersion !== PROTOCOL_VERSION) throw new Error(`The agent speaks ACP version ${String(init.protocolVersion)}; this app speaks version ${PROTOCOL_VERSION}.`);
    const caps = record(init.agentCapabilities);
    const transports = record(caps.mcpCapabilities);
    const passed = ctx.mcpServers.filter((s) => s.transport === 'stdio' || transports[s.transport] === true);
    const skipped = ctx.mcpServers.filter((s) => !passed.includes(s)).map((s) => s.name);
    if (skipped.length) ctx.emit({ kind: 'log', text: `The agent takes no ${skipped.length === 1 ? 'MCP server' : 'MCP servers'} over that transport, so these were left out: ${skipped.join(', ')}.` });
    const mcpServers = passed.map(acpMcpServer);
    if (ctx.resume && caps.loadSession === true) {
      // Loading replays the whole conversation as updates; the timeline already holds it.
      sessionId = ctx.resume;
      replaying = true;
      try { await ask('session/load', { sessionId, cwd: ctx.root, mcpServers }, o.startupTimeoutMs); } finally { replaying = false; }
    } else {
      if (ctx.resume) ctx.emit({ kind: 'log', text: 'This agent cannot load an earlier session, so this turn starts a new conversation without the earlier turns.' });
      sessionId = text((await ask('session/new', { cwd: ctx.root, mcpServers }, o.startupTimeoutMs)).sessionId);
    }
    ctx.emit({ kind: 'init', providerSessionId: sessionId, cwd: ctx.root, permissionMode: ctx.mode, ...(passed.length ? { mcpServers: passed.map((s) => ({ name: s.name, status: 'passed to the agent' })) } : {}) });
    commands.start(sessionId);
    if (ctx.signal.aborted) return;
    const answer = await ask('session/prompt', { sessionId, prompt: [{ type: 'text', text: ctx.prompt }] });
    flush();
    const told = ctx.prompt === COMPACT_COMMAND && text(answer.stopReason) === 'end_turn' ? ctx.recordText?.() : null;
    if (told) {
      await ask('session/prompt', { sessionId, prompt: [{ type: 'text', text: retellTurn(told) }] });
      said = '';
    }
    if (plan.length) ctx.emit({ kind: 'text', text: plan.map((e) => `${e.status === 'completed' ? '[x]' : '[ ]'} ${text(e.content)}`).join('\n') });
    const stopReason = text(answer.stopReason);
    if (stopReason === 'cancelled') return;
    ctx.emit({ kind: 'result', ok: stopReason === 'end_turn', subtype: stopReason || 'unknown', ...(stopReason === 'end_turn' ? {} : { text: `The agent stopped: ${stopReason || 'no reason given'}.` }) });
  } finally {
    ctx.signal.removeEventListener('abort', onAbort);
    for (const withdrawn of asking.values()) withdrawn.abort();
    stopped.catch(() => {});
    rpc.close();
  }
}

export function createAcpProvider(options: AcpOptions): ProviderAdapter {
  return {
    descriptor: DESCRIPTOR,
    bundledLabel: 'started by the command its agent profile names',
    signInHint: 'Sign the agent in from its own command line once, then try again.',
    executable: () => null,
    profileOnly: true,
    runTurn: (ctx) => runAcpTurn(ctx, options),
  };
}
