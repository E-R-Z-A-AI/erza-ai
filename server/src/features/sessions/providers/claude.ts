import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { query, type HookCallback, type PermissionResult, type PermissionRuleValue, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { killProcesses, listDescendants } from '../../../shared/process.ts';
import type { AskQuestion, ProviderDescriptor, SessionEventBody } from '../../../../../contracts/api.ts';
import { sandboxToolFailed } from './sandbox-exit.ts';
import { clip, inputKey, summarize, type EventLimits } from '../events.ts';
import { retellAfterCompaction } from '../handoff-record.ts';
import { ALWAYS_ASK } from '../risk.ts';
import { claudeSkillName } from './claude-skills.ts';
import { configuredModels } from './models.ts';
import type { AgentEnv } from './agent-env.ts';
import type { AccountState, ModelList, ProfileLaunch, ProviderAdapter, SessionGrant, TurnContext } from './types.ts';

const DESCRIPTOR: ProviderDescriptor = {
  id: 'claude',
  name: 'Claude Code',
  modes: [
    { value: 'default', asks: true, label: 'Ask before acting', note: 'Tools your Claude settings do not already allow come here for approval.' },
    { value: 'acceptEdits', label: 'Accept file edits', note: 'File edits are allowed without asking; other tools still ask. Project hooks still apply.' },
    { value: 'plan', asks: true, label: 'Plan only', note: 'Claude plans and changes nothing.' },
    { value: 'bypassPermissions', label: 'Bypass permissions', note: 'Every tool runs without asking, including commands and edits outside the project. Nothing comes here for approval, except that ERZA still refuses what it never runs (deleting the whole disk, a fork bomb, piping a download into a shell). With the agent sandbox on it runs inside the sandbox; without it, a script it runs can read the keys and data.', dangerous: true },
  ],
  defaultMode: 'default',
  capabilities: { approvals: true, resume: true, cancel: true, hookEvents: true, mcp: true, skillAllowlist: true, mcpOnlyProject: true, compact: true, floorsTools: true, forcesAsk: true },
  notes: [
    'Runs Claude Code through the Claude Agent SDK in the project root, with your own Claude Code login or ANTHROPIC_API_KEY.',
    'Project hooks and CLAUDE.md load as they do for claude in that folder.',
    'Tools your Claude settings do not already allow are sent here for approval.',
    'Only the MCP connections enabled for the project here are started: your other Claude MCP servers, plugin servers and claude.ai connectors are not loaded.',
    'Skills chosen for a session limit what Claude lists and opens with its Skill tool. Skills from folders Claude does not load are named in the request with their file instead. Other skill files on disk stay readable.',
    'A run nobody watches stops at a limit of steps, of estimated cost and of time; the steps and cost are limits Claude Code applies itself.',
  ],
  notice: null,
  study: { mode: 'plan', enforced: true, limit: "The project's own settings, hooks, skills and CLAUDE.md are not loaded, and no MCP server starts; Claude Code may only read and search. Your own Claude settings still apply." },
};

type Loose = Record<string, unknown>;
type ResultBody = Extract<SessionEventBody, { kind: 'result' }>;

const nested = (dir: string, inside: string) => { const r = path.relative(path.resolve(inside), path.resolve(dir)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

// The folders of the session's skills, read-only in the container; one under the project or Claude's own folder is reached already, and a grant there could cross a writable path.
export function skillFolders(skills: { path: string }[], root: string): string[] {
  const claudeHome = path.join(os.homedir(), '.claude');
  return [...new Set(skills.map((s) => path.dirname(s.path)))].filter((d) => path.isAbsolute(d) && !nested(d, root) && !nested(d, claudeHome));
}

export function tokenUsage(raw: unknown): Record<string, number> | undefined {
  const n = (key: string) => { const v = (raw as Loose | undefined)?.[key]; return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined; };
  const input = n('input_tokens');
  const output = n('output_tokens');
  if (input === undefined && output === undefined) return undefined;
  // Claude reports cached input apart from input_tokens; the total a person reads includes it, as Codex's does.
  const cached = n('cache_read_input_tokens') ?? 0;
  return { input_tokens: (input ?? 0) + cached + (n('cache_creation_input_tokens') ?? 0), output_tokens: output ?? 0, ...(cached ? { cached_input_tokens: cached } : {}) };
}

// The main loop's last call holds the whole context; a sub-agent's call has its own.
export function claudeContextUsed(m: unknown): number | null {
  const msg = m as Loose | null;
  if (msg?.type !== 'assistant' || msg.parent_tool_use_id) return null;
  const usage = tokenUsage((msg.message as Loose | undefined)?.usage);
  return usage ? usage.input_tokens + usage.output_tokens : null;
}

let anonymous = 0;

export function claudeCall(m: unknown): { key: string; model: string | undefined; usage: Record<string, number> } | null {
  const msg = m as Loose | null;
  const inner = msg?.type === 'assistant' ? (msg.message as Loose | undefined) : undefined;
  const usage = tokenUsage(inner?.usage);
  if (!inner || !usage) return null;
  return { key: String(inner.id ?? msg?.uuid ?? `anonymous-${++anonymous}`), model: typeof inner.model === 'string' ? inner.model : undefined, usage };
}

export function withContext(event: ResultBody, used: number | null, m: unknown): ResultBody {
  const windows = Object.values(((m as Loose).modelUsage ?? {}) as Record<string, Loose>).map((u) => Number(u.contextWindow)).filter((w) => w > 0);
  return used !== null && windows.length ? { ...event, context: { used, window: Math.max(...windows) } } : event;
}

// Every model call of the conversation so far, sub-agents included: the runtime's own usage figure covers the main loop only.
function runningTotal(m: Loose): { costUsd?: number; usage?: Record<string, number> } | undefined {
  const models = Object.values((m.modelUsage ?? {}) as Record<string, Loose>);
  const sum = (key: string) => models.reduce((n, model) => n + (typeof model?.[key] === 'number' ? (model[key] as number) : 0), 0);
  const cached = sum('cacheReadInputTokens');
  const usage = models.length ? { input_tokens: sum('inputTokens') + cached + sum('cacheCreationInputTokens'), output_tokens: sum('outputTokens'), cached_input_tokens: cached } : undefined;
  const costUsd = typeof m.total_cost_usd === 'number' ? m.total_cost_usd : undefined;
  return costUsd === undefined && !usage ? undefined : { ...(costUsd !== undefined ? { costUsd } : {}), ...(usage ? { usage } : {}) };
}

// The tools that write a file named in their input; the path is taken from that input, as Claude Code passed it.
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
function fileTargets(name: string, input: unknown): string[] | undefined {
  if (!FILE_TOOLS.has(name)) return undefined;
  const i = (input ?? {}) as Loose;
  const target = typeof i.file_path === 'string' ? i.file_path : typeof i.notebook_path === 'string' ? i.notebook_path : null;
  return target ? [target] : undefined;
}

const READ_ARG: Record<string, string> = { Read: 'file_path', NotebookRead: 'notebook_path', Grep: 'path', Glob: 'path' };

export const readTarget = (name: string, input: unknown): string[] | undefined => {
  const arg = READ_ARG[name];
  const target = arg ? (input as Loose | null)?.[arg] : undefined;
  return typeof target === 'string' && target ? [target] : undefined;
};

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === 'string' ? c : (c as Loose)?.type === 'text' ? String((c as Loose).text ?? '') : '')).join('');
  return '';
}

// Claude Agent SDK messages to session events. Unknown message types are dropped, never guessed at.
export function mapClaudeMessage(message: unknown, limits: EventLimits, sandboxed = false): SessionEventBody[] {
  const m = message as Loose;
  const out = (s: string) => clip(s, limits.outputChars);
  if (m?.type === 'system') {
    if (m.subtype === 'init') {
      return [{
        kind: 'init', providerSessionId: String(m.session_id ?? ''), model: m.model as string | undefined, cwd: m.cwd as string | undefined,
        permissionMode: m.permissionMode as string | undefined, authSource: m.apiKeySource as string | undefined,
        tools: Array.isArray(m.tools) ? m.tools.length : undefined,
        mcpServers: Array.isArray(m.mcp_servers) ? (m.mcp_servers as Loose[]).map((s) => ({ name: String(s?.name ?? ''), status: String(s?.status ?? '') })) : undefined,
      }];
    }
    if (m.subtype === 'hook_response') {
      return [{
        kind: 'hook', event: String(m.hook_event ?? ''), name: String(m.hook_name ?? ''), outcome: String(m.outcome ?? ''),
        exitCode: typeof m.exit_code === 'number' ? m.exit_code : null, output: out(String(m.output || m.stderr || m.stdout || '')),
      }];
    }
    if (m.subtype === 'compact_boundary') {
      const meta = (m.compact_metadata ?? {}) as Loose;
      return [{ kind: 'log', text: `The runtime compacted the conversation (${String(meta.trigger ?? 'auto')}); it held ${Number(meta.pre_tokens) || 0} tokens before.` }];
    }
    return [];
  }
  if (m?.type === 'assistant') {
    const blocks = ((m.message as Loose)?.content ?? []) as Loose[];
    if (!Array.isArray(blocks)) return [];
    return blocks.flatMap((b): SessionEventBody[] => {
      if (b?.type === 'text' && String(b.text ?? '').trim()) return [{ kind: 'text', text: String(b.text) }];
      if (b?.type === 'tool_use') {
        const paths = fileTargets(String(b.name ?? ''), b.input);
        return [{ kind: 'tool', phase: 'call', toolId: String(b.id ?? ''), name: String(b.name ?? ''), summary: summarize(b.input, limits.summaryChars), inputKey: inputKey(b.input), ...(paths ? { paths } : {}) }];
      }
      return [];
    });
  }
  if (m?.type === 'user') {
    const blocks = (m.message as Loose)?.content;
    if (!Array.isArray(blocks)) return [];
    return (blocks as Loose[]).filter((b) => b?.type === 'tool_result').map((b) => {
      const text = contentText(b.content);
      return {
        kind: 'tool' as const, phase: 'result' as const, toolId: String(b.tool_use_id ?? ''), name: '', summary: '',
        isError: sandboxed ? sandboxToolFailed(text, Boolean(b.is_error)) : Boolean(b.is_error), output: out(explainHookTimeout(text)),
      };
    });
  }
  if (m?.type === 'result') {
    return [{
      kind: 'result', ok: m.subtype === 'success' && !m.is_error, subtype: String(m.subtype ?? ''),
      turns: typeof m.num_turns === 'number' ? m.num_turns : undefined, costUsd: typeof m.total_cost_usd === 'number' ? m.total_cost_usd : undefined,
      durationMs: typeof m.duration_ms === 'number' ? m.duration_ms : undefined, usage: tokenUsage(m.usage),
      ...(runningTotal(m) ? { running: runningTotal(m) } : {}),
      ...(Object.keys((m.modelUsage ?? {}) as object).length ? { models: Object.keys(m.modelUsage as object) } : {}),
      text: explainBilling(typeof m.result === 'string' ? out(m.result) : Array.isArray(m.errors) ? out(m.errors.join('\n')) : undefined),
      ...(m.subtype === 'error_max_turns' ? { limit: 'turns' as const } : m.subtype === 'error_max_budget_usd' ? { limit: 'budget' as const } : {}),
    }];
  }
  return [];
}

const NO_CREDIT = /credit balance is too low|insufficient (credit|balance)/i;
// The API's words name no account; this says which balance ran out and where the key lives.
export const explainBilling = (text: string | undefined): string | undefined => (text && NO_CREDIT.test(text)
  ? `${text}. The account this key belongs to has too little credit for a session's request; a short test can still pass. Add credit to that key's workspace with its provider, or replace the key on Models, under its provider.`
  : text);

// Claude Code's own MCP naming: server and tool with anything outside [A-Za-z0-9_-] replaced.
const mcpKey = (part: string) => part.replace(/[^A-Za-z0-9_-]/g, '_');
export const claudeMcpToolName = (server: string, tool: string) => `mcp__${mcpKey(server)}__${mcpKey(tool)}`;

type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions';
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
// Tools whose input names a command line ERZA reads for danger.
const COMMAND_INPUT = new Set([...SHELL_TOOLS, 'Monitor']);

// "Allow for this session" as narrow as Claude's rules go: a shell command exactly as written, any other tool as a
// whole. A command with a * is offered once only, since Claude reads * in a rule as a wildcard.
export function claudeSessionRule(toolName: string, input: unknown, summaryChars: number): { grant: SessionGrant; rule: PermissionRuleValue } | null {
  const command = (input as Loose | null)?.command;
  // A Monitor allowed as a whole would run any later command unseen, and Claude's rules cannot name one command of it.
  if (ALWAYS_ASK.has(toolName) || toolName === 'Monitor') return null;
  if (SHELL_TOOLS.has(toolName)) {
    if (typeof command !== 'string' || !command.trim() || command.includes('*')) return null;
    return { rule: { toolName, ruleContent: command }, grant: { keys: [`${toolName}(${command})`], covers: `this exact command whenever Claude runs it again in this session: ${clip(command, summaryChars)}` } };
  }
  return { rule: { toolName }, grant: { keys: [toolName], covers: `every ${toolName} call for the rest of this session, whatever its input` } };
}

// A session nobody types to cannot use Claude Code's background commands or its own wake-ups: it would end its answer
// and wait open for a wake-up nobody needs, and reading a background command's output from its temp folder is refused.
export const CLAUDE_NO_SELF_SCHEDULING = { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', CLAUDE_CODE_DISABLE_CRON: '1' } as const;

// Claude Code's shell tool stops a command at these limits; the agent environment is an allowlist, so only these apply.
export const bashLimitEnv = (o: Pick<ClaudeOptions, 'bashTimeoutMs' | 'bashMaxTimeoutMs'>): Record<string, string> => ({ ...(o.bashTimeoutMs ? { BASH_DEFAULT_TIMEOUT_MS: String(o.bashTimeoutMs) } : {}), ...(o.bashMaxTimeoutMs ? { BASH_MAX_TIMEOUT_MS: String(o.bashMaxTimeoutMs) } : {}) });

// What Claude Code loads when it is given no setting sources (seen 2026-11-26: project hooks ran with none given).
const ALL_SOURCES: ('user' | 'project' | 'local')[] = ['user', 'project', 'local'];

interface ClaudeOptions { afterResultMs?: number; hookTimeoutSec?: number; bashTimeoutMs?: number; bashMaxTimeoutMs?: number; executable: () => string | null; studyTools?: string[]; model: string | null; fallbackModels?: string[]; limits: EventLimits; agentEnv: AgentEnv; listTimeoutMs: number; stopGraceMs: number; inheritEndpoint?: boolean; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null; settingSources?: ('user' | 'project' | 'local')[] | null; unattendedSettingSources?: ('user' | 'project' | 'local')[] | null; blockCompact?: boolean; mcpConfigDir?: string }

// Another Anthropic-compatible endpoint (an LLM gateway) through Claude Code's own variables. Only the key the profile
// names is sent there: the person's Anthropic key and token are left out, so they never reach another host.
// The folder's own settings can allow tools and run hooks, so an unattended run loads them only once the person has accepted what runs there.
export function unattendedSources(sources: ('user' | 'project' | 'local')[] | null | undefined, ctx: Pick<TurnContext, 'projectSettings' | 'emit'>): ('user' | 'project' | 'local')[] | null | undefined {
  if (ctx.projectSettings || !sources?.some((s) => s !== 'user')) return sources;
  ctx.emit({ kind: 'log', text: 'Project Claude settings were not loaded: what runs here is not accepted yet.' });
  return sources.filter((s) => s === 'user');
}

export function claudeEndpointEnv(launch: ProfileLaunch | undefined, base: NodeJS.ProcessEnv): Record<string, string | undefined> | undefined {
  if (!launch?.baseUrl) return undefined;
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, ...rest } = base;
  // As ANTHROPIC_API_KEY, never ANTHROPIC_AUTH_TOKEN: with a Claude subscription signed in, a token is passed over and the
  // session is billed to the subscription instead (seen 2026-11-18: "Credit balance is too low" on a key with credit).
  return { ...rest, ANTHROPIC_BASE_URL: launch.baseUrl, ANTHROPIC_API_KEY: launch.keyEnv ? base[launch.keyEnv] : undefined, ANTHROPIC_AUTH_TOKEN: undefined };
}

// Variables another tool can leave in the shell profile (Jan writes such a block) to send every Claude Code session elsewhere.
export const CLAUDE_REROUTE_VARS = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL'];

// Where a session's requests go is decided here: the profile's endpoint, or Anthropic. Inherited rerouting is dropped unless the person keeps it.
export function claudeSessionEnv(launch: ProfileLaunch | undefined, base: NodeJS.ProcessEnv, inheritEndpoint: boolean): Record<string, string | undefined> {
  const own = claudeEndpointEnv(launch, base);
  if (inheritEndpoint) return own ?? base;
  const env: Record<string, string | undefined> = { ...base };
  for (const name of CLAUDE_REROUTE_VARS) delete env[name];
  return own ? { ...env, ANTHROPIC_BASE_URL: own.ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY: own.ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN: undefined } : env;
}

// Asked of a Claude Code process that is given no prompt, so no model is called.
async function listModels(options: ClaudeOptions): Promise<ModelList> {
  const abortController = new AbortController();
  const closed = new Promise<void>((resolve) => abortController.signal.addEventListener('abort', () => resolve(), { once: true }));
  async function* nothing(): AsyncGenerator<SDKUserMessage> { await closed; }
  const executable = options.executable();
  let timer: NodeJS.Timeout | undefined;
  let q: Query | null = null;
  try {
    q = query({ prompt: nothing(), options: { cwd: os.tmpdir(), abortController, strictMcpConfig: true, env: claudeSessionEnv(undefined, options.agentEnv('claude'), options.inheritEndpoint ?? false), ...(executable ? { pathToClaudeCodeExecutable: executable } : {}) } });
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${Math.round(options.listTimeoutMs / 1000)} s`)), options.listTimeoutMs); });
    const models = await Promise.race([q.supportedModels(), timeout]);
    return { models: models.map((m) => ({ id: m.value, label: m.displayName || m.value, description: m.description })), problem: null };
  } catch (e) {
    return configuredModels(options.fallbackModels, e, 'ACC_CLAUDE_MODELS');
  } finally {
    clearTimeout(timer);
    abortController.abort();
    q?.close();
  }
}

interface UsageWindow { utilization?: number | null; resets_at?: string | null }

// Sign-in and plan usage from a process given no prompt, so no model is called. The usage call is marked experimental
// by the SDK, so a failure there leaves the limit unknown rather than failing the read.
async function readAccount(options: ClaudeOptions): Promise<AccountState> {
  const abortController = new AbortController();
  const closed = new Promise<void>((resolve) => abortController.signal.addEventListener('abort', () => resolve(), { once: true }));
  async function* nothing(): AsyncGenerator<SDKUserMessage> { await closed; }
  const executable = options.executable();
  let timer: NodeJS.Timeout | undefined;
  let q: Query | null = null;
  try {
    q = query({ prompt: nothing(), options: { cwd: os.tmpdir(), abortController, strictMcpConfig: true, env: claudeSessionEnv(undefined, options.agentEnv('claude'), options.inheritEndpoint ?? false), ...(executable ? { pathToClaudeCodeExecutable: executable } : {}) } });
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${Math.round(options.listTimeoutMs / 1000)} s`)), options.listTimeoutMs); });
    const info = await Promise.race([q.accountInfo(), timeout]);
    if (!info.email && !info.apiKeySource && !info.tokenSource && info.apiProvider === 'firstParty') return { signedIn: false, limited: false, until: null, detail: 'Claude Code is not signed in.' };
    const usage = await Promise.race([q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), timeout]).catch(() => null);
    if (!usage?.rate_limits_available) return { signedIn: true, limited: false, until: null, detail: usage ? 'Signed in; no plan limit applies.' : 'Signed in; the plan usage could not be read.' };
    const windows = (Object.values(usage.rate_limits ?? {}) as unknown[]).filter((w): w is UsageWindow => !!w && typeof w === 'object' && typeof (w as UsageWindow).utilization === 'number');
    const full = windows.filter((w) => (w.utilization ?? 0) >= 100).map((w) => w.resets_at ?? '').filter(Boolean).sort();
    return full.length || windows.some((w) => (w.utilization ?? 0) >= 100)
      ? { signedIn: true, limited: true, until: full.at(-1) ?? null, detail: 'The usage limit of the Claude plan is reached.' }
      : { signedIn: true, limited: false, until: null, detail: 'Signed in; the plan has usage left.' };
  } finally {
    clearTimeout(timer);
    abortController.abort();
    q?.close();
  }
}

// The SDK would put this on the claude command line, where any process of the user can read the keys and headers in it.
function writeMcpConfig(dir: string, ctx: Pick<TurnContext, 'mcpServers'>): string {
  const mcpServers = Object.fromEntries(ctx.mcpServers.map((s) => [s.name, { ...(s.transport === 'stdio' ? { type: 'stdio' as const, command: s.command, args: s.args, env: s.env } : { type: s.transport, url: s.url, headers: s.headers }), ...(s.alwaysLoad ? { alwaysLoad: true } : {}) }]));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${randomUUID()}.json`);
  fs.writeFileSync(file, JSON.stringify({ mcpServers }), { mode: 0o600 });
  return file;
}

type Settings = Record<string, unknown>;

// Both swapped copies load as one settings object: each event's hook groups are kept from both.
function mergeSettings(user: Settings | null, project: Settings | null): Settings | null {
  if (!user || !project) return user ?? project;
  const hooks: Record<string, unknown[]> = {};
  for (const source of [user, project]) for (const [event, groups] of Object.entries((source.hooks && typeof source.hooks === 'object' ? source.hooks as Record<string, unknown> : {}))) if (Array.isArray(groups)) hooks[event] = [...(hooks[event] ?? []), ...groups];
  return { ...user, ...project, hooks };
}

async function runTurn(ctx: TurnContext, options: ClaudeOptions): Promise<void> {
  const abortController = new AbortController();
  let cli: { pid?: number } | null = null;
  let q: Query | null = null;
  // The turn is interrupted first, so the model is not asked about a stopped command. Commands the agent started
  // run under the CLI and, on Windows, outlive it: they are listed while it is alive and stopped after it closes.
  // Bounded by the stop grace: at shutdown the bridge waits no longer than that before it exits.
  const stopWithin = Math.min(options.listTimeoutMs, options.stopGraceMs);
  const onAbort = async () => {
    void q?.interrupt().catch(() => undefined);
    const started = cli?.pid ? await listDescendants(cli.pid, stopWithin) : [];
    abortController.abort();
    await killProcesses(started, stopWithin);
  };
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  const executable = options.executable();
  const model = ctx.model ?? options.model;
  // The SDK replaces the environment when given one: the endpoint's (or the inherited) one first, the identity on top.
  const env = { ...bashLimitEnv(options), ...claudeSessionEnv(ctx.launch, { ...options.agentEnv('claude', [ctx.launch?.keyEnv]), ...ctx.env }, options.inheritEndpoint ?? false), ...ctx.env };
  // Denied tools are removed from the model's context by the runtime; allowed ones still pass the approval path, so they are logged.
  const sandbox = ctx.sandbox?.claude;
  const chosen = ctx.unattended ? unattendedSources(options.unattendedSettingSources, ctx) : options.settingSources;
  // Inside isolation the kit's hooks start through PowerShell: that copy of the project's settings loads in place of its file.
  const kitSwap = !ctx.study && sandbox?.projectSettings && (chosen ?? ALL_SOURCES).includes('project') ? sandbox.projectSettings : null;
  // The person's own copy loads above the project's file; the hooks are the reason, and ERZA's approvals apply either way.
  const userSwap = sandbox?.userSettings && (chosen ?? ALL_SOURCES).includes('user') ? sandbox.userSettings : null;
  const swapped = mergeSettings(userSwap, kitSwap);
  const sources = swapped ? (chosen ?? ALL_SOURCES).filter((s) => !(s === 'project' && kitSwap) && !(s === 'user' && userSwap)) : chosen;
  if (kitSwap) ctx.emit({ kind: 'log', text: "The harness kit's hooks start through PowerShell here: Git Bash, their usual launcher, cannot start inside isolation." });
  if (userSwap) ctx.emit({ kind: 'log', text: 'Your own hooks do not run inside isolation; they still run in your own Claude Code, and your settings file is unchanged.' });
  const flag = swapped || ctx.networkEnv ? { ...swapped, ...(ctx.networkEnv ? { env: { ...(swapped?.env as Record<string, string> | undefined), ...ctx.networkEnv } } : {}) } : null;
  const denied = ctx.mcpServers.flatMap((s) => [...(s.hides ?? []), ...Object.entries(s.toolRules ?? {}).flatMap(([tool, rule]) => (rule === 'deny' ? [claudeMcpToolName(s.name, tool)] : []))]);
  const mcpFile = ctx.mcpServers.length ? writeMcpConfig(options.mcpConfigDir ?? os.tmpdir(), ctx) : null;
  let hookFailure: string | null = null;
  const floored = failClosed(ctx, () => hookFailure);
  // The folder each call runs in, which only the hook is told; canUseTool takes it by the call's id.
  const cwds = new Map<string, string>();
  const logStderr = (data: { toString(): string }) => { const text = data.toString().trim(); if (text) ctx.emit({ kind: 'log', text: clip(text, options.limits.outputChars) }); };
  try {
    q = query({
      prompt: ctx.prompt,
      options: {
        cwd: ctx.root,
        abortController,
        permissionMode: ctx.mode as PermissionMode,
        ...(ctx.mode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
        includeHookEvents: true,
        ...(denied.length || sandbox?.disallowedTools.length ? { disallowedTools: [...denied, ...(sandbox?.disallowedTools ?? [])] } : {}),
        // Settings from the user only, and an allowlist of tools rather than a list of writing ones to deny, so a tool added later stays out.
        ...(ctx.study ? { settingSources: ['user' as const], tools: options.studyTools ?? [] } : sources ? { settingSources: sources } : {}),
        // Flag settings outrank the project's and the user's, so their env cannot point the CLI past ERZA's proxy.
        ...(flag ? { settings: flag } : {}),
        ...(ctx.resume ? { resume: ctx.resume } : {}),
        ...(model ? { model } : {}),
        ...(ctx.ceiling?.turns ? { maxTurns: ctx.ceiling.turns } : {}),
        ...((ctx.effort ?? options.effort) ? { effort: (ctx.effort ?? options.effort) as NonNullable<ClaudeOptions['effort']> } : {}),
        ...(ctx.ceiling?.budgetUsd ? { maxBudgetUsd: ctx.ceiling.budgetUsd } : {}),
        env,
        ...(sandbox ? { systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, append: sandbox.instructions } } : {}),
        ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
        ...(ctx.skills ? { skills: ctx.skills.flatMap((s) => claudeSkillName(s, ctx.root) ?? []) } : {}),
        // The project's enabled connections are the whole MCP set unless the project keeps Claude's own servers too.
        strictMcpConfig: ctx.study === true || !ctx.keepRuntimeMcp,
        ...(mcpFile ? { extraArgs: { 'mcp-config': mcpFile } } : {}),
        spawnClaudeCodeProcess: sandbox ? (spawnOptions) => sandbox.spawn(spawnOptions, { files: [...(mcpFile ? [mcpFile] : []), ...skillFolders(ctx.skills ?? [], ctx.root)], onStderr: logStderr, onPid: (pid) => { cli = { pid }; } }) : (spawnOptions) => {
          const child = spawn(spawnOptions.command, spawnOptions.args, { cwd: spawnOptions.cwd, env: spawnOptions.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
          child.stderr.on('data', logStderr);
          spawnOptions.signal?.addEventListener('abort', () => { if (child.exitCode === null) child.kill(); }, { once: true });
          cli = child;
          return child;
        },
        hooks: { PreToolUse: [{ ...(options.hookTimeoutSec ? { timeout: options.hookTimeoutSec } : {}), hooks: [claudeFloorHook({ ...floored, mustAsk: ctx.mustAsk }, options.limits, cwds)] }], SessionStart: [{ hooks: [retellAfterCompact(ctx)] }], ...(options.blockCompact ? { PreCompact: [{ hooks: [blockAutoCompact] }] } : {}) },
        canUseTool: async (toolName, input, { signal, toolUseID }): Promise<PermissionResult> => {
          const cwd = cwds.get(toolUseID);
          cwds.delete(toolUseID);
          const session = claudeSessionRule(toolName, input, options.limits.summaryChars);
          const command = (input as Loose | null)?.command;
          const given = input as Loose | null;
          const written = typeof given?.content === 'string' ? given.content : typeof given?.new_string === 'string' ? given.new_string : undefined;
          const questions = toolName === 'AskUserQuestion' ? askQuestions(input) : undefined;
          const plan = toolName === 'ExitPlanMode' && typeof given?.plan === 'string' && given.plan.trim() ? given.plan : undefined;
          const detail = { command: COMMAND_INPUT.has(toolName) && typeof command === 'string' ? command : undefined, ...(cwd ? { cwd } : {}), paths: fileTargets(toolName, input), input, ...(written ? { preview: clip(written, options.limits.outputChars) } : {}), ...(questions ? { questions } : {}), ...(plan ? { plan } : {}) };
          const decision = await ctx.requestApproval(toolName, questions ? clip(questions.map((q) => q.question).join(' / '), options.limits.summaryChars) : summarize(input, options.limits.summaryChars), signal, session?.grant, detail);
          if (!decision.allow) return { behavior: 'deny', message: decision.reason };
          if (questions && decision.answers) return { behavior: 'allow', updatedInput: { ...(input as Loose), answers: decision.answers } };
          // A file tool's grant stays with ERZA, which still sees each later call and holds back a write to a protected place.
          return decision.scope === 'session' && session && !FILE_TOOLS.has(toolName)
            ? { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'addRules', rules: [session.rule], behavior: 'allow', destination: 'session' }] }
            : { behavior: 'allow', updatedInput: input };
        },
      },
    });
    let used: number | null = null;
    const messages = q[Symbol.asyncIterator]();
    let answered = false;
    for (;;) {
      const next = messages.next();
      // After a final answer Claude Code normally ends the turn; one a Stop hook reopened can stay silent and open forever.
      const quiet = options.afterResultMs;
      const got: IteratorResult<SDKMessage> | null = answered && quiet ? await Promise.race([next, new Promise<null>((r) => setTimeout(() => r(null), quiet).unref())]) : await next;
      if (got === null) {
        ctx.emit({ kind: 'log', text: `Claude Code sent nothing for ${Math.round(quiet! / 1000)} seconds after its final answer, so ERZA closed the turn and kept that answer.` });
        void messages.return?.(undefined);
        await onAbort();
        break;
      }
      if (got.done) break;
      const message: SDKMessage = got.value;
      // Trailing bookkeeping messages after the answer (state changes, rate limits) must not disarm the guard; only new work does.
      if (message.type === 'result') answered = true;
      else if (message.type === 'assistant' || message.type === 'user') answered = false;
      const now = claudeContextUsed(message);
      if (now !== null && now !== used) ctx.emit({ kind: 'context', used: now, window: 0 });
      used = now ?? used;
      const call = claudeCall(message);
      if (call) ctx.reportUsage?.(call.key, call.model, call.usage);
      for (const event of mapClaudeMessage(message, options.limits, !!sandbox)) {
        ctx.emit(event.kind === 'result' ? withContext(event, used, message) : event);
        if (sandbox && !hookFailure && hookDidNotRun(event)) {
          hookFailure = `A hook (${event.kind === 'hook' ? event.name : ''}) could not run inside the sandbox, so every further tool call is refused and the turn was stopped.`;
          ctx.emit({ kind: 'error', message: hookFailure });
          void onAbort();
        }
      }
    }
  } finally {
    ctx.signal.removeEventListener('abort', onAbort);
    if (mcpFile) fs.rmSync(mcpFile, { force: true });
  }
}

// The summary a compaction leaves may word a decision loosely, so the record is put back in the agent's context, word for word.
// Unverified against a live Claude Code: SessionStart is documented to run with source 'compact' after a compaction.
export const retellAfterCompact = (ctx: Pick<TurnContext, 'recordText'>): HookCallback => async (input) => {
  const record = input.hook_event_name === 'SessionStart' && input.source === 'compact' ? ctx.recordText?.() : null;
  return record ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: retellAfterCompaction(record) } } : {};
};

// Runs before the permission mode, so it holds in bypass too (measured 2026-11-14, SDK 0.3.322). A hook that throws lets
// the call through, so any failure here refuses instead.
// Untested against a live Claude Code: the SDK types give PreCompact no output of its own, only the generic decision.
const blockAutoCompact: HookCallback = async (input) => (input.hook_event_name === 'PreCompact' && input.trigger === 'auto'
  ? { decision: 'block', reason: 'ERZA hands the work to a fresh session instead of compacting it.' } : {});

export function askQuestions(input: unknown): AskQuestion[] | undefined {
  const list = (input as Loose | null)?.questions;
  if (!Array.isArray(list)) return undefined;
  const out = list.flatMap((q: Loose): AskQuestion[] => (typeof q?.question === 'string' && Array.isArray(q.options)
    ? [{ question: q.question, ...(typeof q.header === 'string' ? { header: q.header } : {}), multiSelect: q.multiSelect === true,
      options: q.options.flatMap((o: Loose) => (typeof o?.label === 'string' ? [{ label: o.label, ...(typeof o.description === 'string' ? { description: o.description } : {}) }] : [])) }] : []));
  return out.length ? out : undefined;
}

export const explainHookTimeout = (text: string): string => (/PreToolUse hook did not respond/.test(text) ? `${text} ERZA's own tool-call check did not answer in time, so the call was not run. Retry it; if it repeats, ERZA was busy or unreachable (see ACC_CLAUDE_HOOK_TIMEOUT_SEC).` : text);

// A hook that failed to run (not one that ran and said no, which exits 2) tells nothing about the call it guarded.
export const hookDidNotRun = (e: SessionEventBody): boolean => e.kind === 'hook' && (e.event === 'PreToolUse' || e.event === 'PermissionRequest') && e.outcome === 'error' && e.exitCode !== 2;

// While a guarding hook is known to have failed to run, every call is refused with its reason; otherwise the floor decides.
export const failClosed = (ctx: Pick<TurnContext, 'floor'>, failure: () => string | null): Pick<TurnContext, 'floor'> => ({ floor: (tool, summary, detail) => failure() ?? ctx.floor?.(tool, summary, detail) ?? null });

// mustAsk: a hook's ask outranks the allow lists of the user's and the project's settings, so the call reaches canUseTool and the person.
export function claudeFloorHook(ctx: Pick<TurnContext, 'floor' | 'mustAsk'>, limits: EventLimits, cwds?: Map<string, string>): HookCallback {
  const deny = (reason: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: reason } });
  const ask = { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'ask' as const, permissionDecisionReason: 'ERZA brings this call to the person before it runs.' } };
  return async (input, toolUseID) => {
    try {
      const { tool_name: tool, tool_input: given, cwd } = input as { tool_name?: string; tool_input?: unknown; cwd?: string };
      if (toolUseID && cwd) cwds?.set(toolUseID, cwd);
      const command = (given as Loose | null)?.command;
      const detail = { command: COMMAND_INPUT.has(tool ?? '') && typeof command === 'string' ? command : undefined, ...(cwd ? { cwd } : {}), paths: fileTargets(tool ?? '', given), reads: readTarget(tool ?? '', given), input: given };
      const refused = ctx.floor?.(tool ?? '', summarize(given, limits.summaryChars), detail);
      return refused ? deny(refused) : ctx.mustAsk?.(tool ?? '', summarize(given, limits.summaryChars), detail) ? ask : {};
    } catch (error) {
      return deny(`ERZA could not check this call, so it was refused: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
}

export function createClaudeProvider(options: ClaudeOptions): ProviderAdapter {
  return {
    descriptor: DESCRIPTOR,
    needsProgram: true,
    bundledLabel: 'bundled with the Claude Agent SDK',
    signInHint: "Run 'claude' in a terminal once to sign in (or set ANTHROPIC_API_KEY), then try again.",
    executable: options.executable,
    nativeSkillName: claudeSkillName,
    runTurn: (ctx) => runTurn(ctx, options),
    listModels: () => listModels(options),
    account: () => readAccount(options),
  };
}
