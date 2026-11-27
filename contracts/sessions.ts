import type { PersonaDeniable } from './personas.ts';
import type { AgentTranscriptSegment } from './agent-tools.ts';
import type { ProviderDescriptor } from './agents.ts';
import type { AutoStamp } from './auto.ts';
import type { RoutingStamp } from './routing.ts';
import type { CommandSuggestion, RiskTier } from './evidence.ts';
import type { DecidedBy, DecisionRef } from './permission-layers.ts';
import type { SessionEffort } from './models.ts';
import type { ApprovalState } from './report.ts';
import type { SessionPersona } from './personas.ts';
import type { SandboxStamp } from './sandbox.ts';
import type { SessionSkillSet } from './skills.ts';
import type { TeamSettings } from './team.ts';

// limited: stopped by ERZA or the runtime at a ceiling set for the run, which is not a failure.
export const SESSION_STATUSES = ['starting', 'running', 'awaiting-approval', 'cancelling', 'completed', 'failed', 'cancelled', 'interrupted', 'limited'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
export const ACTIVE_SESSION_STATUSES: readonly SessionStatus[] = ['starting', 'running', 'awaiting-approval', 'cancelling'];
export const isActiveSession = (status: string): boolean => (ACTIVE_SESSION_STATUSES as readonly string[]).includes(status);
// Waiting on a person is its own state: shown and counted apart from running, never as both.
export const isStoppedSession = (status: string): boolean => status === 'failed' || status === 'cancelled' || status === 'interrupted' || status === 'limited';
export const isWaitingSession = (s: { status: string; pendingApprovals?: number }): boolean => s.status === 'awaiting-approval' || (isActiveSession(s.status) && (s.pendingApprovals ?? 0) > 0);
export const isRunningSession = (s: { status: string; pendingApprovals?: number }): boolean => isActiveSession(s.status) && !isWaitingSession(s);
// A turn that reported success after an approval in it expired did not do what was asked.
export const endedUnanswered = (r: { status: string; turn: number; events: readonly { kind: string; turn: number; state?: string }[] }): boolean =>
  r.status === 'completed' && r.events.some((e) => e.kind === 'approval' && e.state === 'expired' && e.turn === r.turn);

// A workflow step's session is reachable but not listed among conversations; one that wants an answer never hides.
export const isQuietStep = (s: { origin?: string; status: string; pendingApprovals?: number }): boolean => s.origin === 'workflow' && !isWaitingSession(s);

export interface AskOption { label: string; description?: string }
export interface AskQuestion { question: string; header?: string; options: AskOption[]; multiSelect?: boolean }

export type SessionEventBody =
  // stop, on a cancelled status: whether the runtime's turn actually ended after the cancel, or the wait for it ran out.
  | { kind: 'status'; status: SessionStatus; message?: string; stop?: 'confirmed' | 'unconfirmed' }
  | { kind: 'init'; providerSessionId: string; model?: string; cwd?: string; permissionMode?: string; authSource?: string; tools?: number; mcpServers?: { name: string; status: string }[] }
  | { kind: 'text'; text: string }
  // The person's own words for a turn, without the project context the app puts before them.
  | { kind: 'prompt'; text: string }
  // paths: the files a file tool names in its own input, as the runtime reported them; never guessed from a command.
  | { kind: 'tool'; phase: 'call' | 'result'; toolId: string; name: string; summary: string; isError?: boolean; output?: string; paths?: string[]; inputKey?: string }
  | { kind: 'hook'; event: string; name: string; outcome: string; exitCode: number | null; output: string }
  // scope: on a pending approval, 'session' means it may also be allowed for the rest of the session, and reason says what
  // that covers; on an allowed one, what was granted.
  // questions: an AskUserQuestion request, answered with answers (question text to the chosen labels, comma-separated, or free text). plan, planFile: an ExitPlanMode request's plan and where ERZA kept it.
  // decidedBy: the layer that settled it at once, because nobody is there to ask, the approval time ran out, or a check refused it; absent means a person did. ref: which rule and why, absent on older entries.
  // danger: why ERZA found the command dangerous; such a request is never answered by a tier policy, a command rule or a session grant.
  // suggest: on a pending one, a command the person keeps allowing here, offered once per session as a rule.
  | { kind: 'approval'; approvalId: string; tool: string; summary: string; preview?: string; questions?: AskQuestion[]; answers?: Record<string, string>; plan?: string; planFile?: string; state: ApprovalState; reason?: string; scope?: 'once' | 'session'; tier?: RiskTier; decidedBy?: DecidedBy; ref?: DecisionRef; danger?: string; suggest?: CommandSuggestion }
  // limit: the runtime ended the turn at the step or spending ceiling ERZA gave it.
  // running: what the runtime reports for the whole conversation so far, sub-agents included; costUsd and usage are this turn's own share of it.
  | { kind: 'result'; ok: boolean; subtype: string; turns?: number; costUsd?: number; durationMs?: number; text?: string; usage?: Record<string, number>; limit?: 'turns' | 'budget'; models?: string[]; running?: RunningTotal; context?: ContextUse }
  | { kind: 'error'; message: string }
  // The turn's cost so far, estimated from streamed tokens and the price table; null: not computable for this model.
  | { kind: 'cost'; estimateUsd: number | null }
  // How full the context is during a turn; window is the last one a result measured.
  | { kind: 'context'; used: number; window: number }
  | { kind: 'log'; text: string };
export type SessionEvent = SessionEventBody & { seq: number; at: string; turn: number };

// When the agent opened a skill: a tool call naming its folder and SKILL.md by any path form, or Claude's own Skill
// tool called with its folder name (plugin skills as plugin:folder). Null when it never did.
export function skillOpenedAt(events: SessionEvent[], skillPath: string): SessionEvent | null {
  const parts = skillPath.replace(/\\/g, '/').toLowerCase().split('/');
  const tail = parts.slice(-2).join('/');
  const folder = parts[parts.length - 2] ?? '';
  return events.find((e) => {
    if (e.kind !== 'tool' || e.phase !== 'call') return false;
    if (e.name === 'Skill') {
      const named = /"skill"\s*:\s*"([^"]+)"/.exec(e.summary)?.[1].toLowerCase() ?? e.summary.trim().toLowerCase();
      if (named === folder || named.endsWith(`:${folder}`)) return true;
    }
    return [e.summary, ...(e.paths ?? [])].join('\n').replace(/\\/g, '/').toLowerCase().includes(tail);
  }) ?? null;
}
export interface RunningTotal { costUsd?: number; usage?: Record<string, number> }
export type ResultEvent = Extract<SessionEvent, { kind: 'result' }>;
// A session's handoff record: written by code after every finished turn. state is rewritten each time and the one it
// replaces goes to archive; decisions are appended word for word and never changed. id is a number and a name.
export interface HandoffState { done: string[]; stoppedAt: string; next: string | null; at: string; turn: number }
export interface HandoffDecision { text: string; why: string | null; by: 'person' | 'agent'; at: string; turn: number }
export interface HandoffRecordSummary { id: string; sessionId: string; goal: string; updatedAt: string; open: number }
export interface HandoffRecordListResponse { records: HandoffRecordSummary[]; total: number }
export interface HandoffRecordResponse { record: HandoffRecord | null }
export interface HandoffRecord { id: string; sessionId: string; projectId: string; goal: string; state: HandoffState; decisions: HandoffDecision[]; open: string[]; verify: string[]; archive: HandoffState[]; updatedAt: string }
// Tokens in the model's context after the turn's last call, and the model's window; only for a checkpoint, never for cost.
export interface ContextUse { used: number; window: number }
export interface ContextShare extends ContextUse { at: string; source: 'result' | 'progress' }

// null: no result carried that figure. NotReportedBy: runtimes with a result that did not.
// inputTokens includes cachedTokens, the input re-read from the runtime's cache.
export interface UsageTotals { costUsd: number | null; inputTokens: number | null; cachedTokens: number | null; outputTokens: number | null; costNotReportedBy: string[]; tokensNotReportedBy: string[] }
export const emptyUsage = (): UsageTotals => ({ costUsd: null, inputTokens: null, cachedTokens: null, outputTokens: null, costNotReportedBy: [], tokensNotReportedBy: [] });
export function addUsage(into: UsageTotals, provider: string, result: ResultEvent): void {
  const missing = (list: string[]) => { if (!list.includes(provider)) list.push(provider); };
  if (typeof result.costUsd === 'number') into.costUsd = (into.costUsd ?? 0) + result.costUsd; else missing(into.costNotReportedBy);
  const input = result.usage?.input_tokens;
  const output = result.usage?.output_tokens;
  if (typeof input === 'number' || typeof output === 'number') {
    into.inputTokens = (into.inputTokens ?? 0) + (input ?? 0);
    into.cachedTokens = (into.cachedTokens ?? 0) + (result.usage?.cached_input_tokens ?? 0);
    into.outputTokens = (into.outputTokens ?? 0) + (output ?? 0);
  } else missing(into.tokensNotReportedBy);
}

export interface SessionRecord {
  id: string;
  provider: string;
  projectId: string;
  projectName: string;
  root: string;
  title: string;
  status: SessionStatus;
  createdAt: string;
  updatedAt: string;
  providerSessionId: string | null;
  model: string | null;
  requestedModel?: string;
  observedModel?: string;
  // While a turn runs: its estimated cost so far; null when no estimate can be made.
  liveCostUsd?: number | null;
  mode: string;
  turn: number;
  droppedEvents: number;
  // What the project had enabled when the session started; absent on sessions from before capabilities existed.
  capabilities?: SessionCapabilities;
  // Started by a schedule with nobody there to answer approvals.
  unattended?: boolean;
  scheduleId?: string;
  origin?: 'workflow';
  // Team mode: a lead carries the limits the person chose; a child names its lead and its task there.
  team?: TeamSettings;
  parentId?: string;
  teamTaskId?: string;
  teamWrites?: string[];
  // A workflow team member: a risky operation (a dangerous command, a protected file, a call out) always asks the person,
  // as does any tier listed here, the lead's refusals an approved exception lets through.
  memberAsks?: PersonaDeniable[];
  doneWhen?: string;
  profileId?: string;
  persona?: SessionPersona;
  // Ran in a mode that bypasses approvals; shown as a standing warning.
  dangerous?: boolean;
  // The last turn ran with approvals off because the project says Bypass and the session was isolated.
  bypassed?: boolean;
  sample?: true;
  // Study mode: the folder's own settings were not loaded and the runtime could not write.
  study?: boolean;
  handoffFrom?: string;
  handoffTo?: string;
  // How full the context was when a turn crossed ACC_HANDOFF_AT; the session then suggests a fresh one.
  contextFull?: number;
  // The latest measured share, replaced on every reading and never averaged.
  context?: ContextShare;
  // Set when this many turns in a row came back with no context reading; ERZA then cannot tell how full the context is.
  contextBlind?: boolean;
  // Slash commands an ACP agent listed for this session on its last turn; Compact is offered when it lists `compact`.
  agentCommands?: string[];
  // Set when ERZA's refusal breaker stopped a turn; such a run is never continued automatically.
  breaker?: boolean;
  auto?: AutoStamp;
  routing?: RoutingStamp;
  effort?: SessionEffort;
  sandbox?: SandboxStamp;
  // The person started it without isolation because hooks could not run inside it.
  withoutIsolation?: boolean;
  events: SessionEvent[];
}
// how, for a skill: native when the runtime was limited to it by name, listed when it was named in the prompt with its file.
export interface CapabilityRef { id: string; name: string; path?: string; how?: 'native' | 'listed' }
// skillsRestricted: the runtime saw only these skills; false or absent means it also kept every skill it finds on its own.
// runtimeMcp: the runtime also had the MCP servers from its own configuration, beyond the ones listed in mcp.
// memory: what the session was told from the person's own memory; absent when there was nothing to tell.
// hiddenRemoved: hidden characters taken out of memory and project text before the session was told it.
// skillSet: the skills were given as ordered steps.
export interface SessionCapabilities { skillSet?: SessionSkillSet; context: boolean; skills: CapabilityRef[]; mcp: CapabilityRef[]; mcpSkipped: string | null; stage?: SessionStage | null; skillsRestricted?: boolean; runtimeMcp?: boolean; memory?: { identity: boolean; entries: number; withheld?: 'paused' | 'excluded' }; hiddenRemoved?: number }

// What the text check found: tags, bidi and invisible are hidden characters; steering is a phrase heuristic, not a verdict.
// at is a character offset and line is 1-based; unchecked means the text was longer than the check reads.
export const HIDDEN_SCAN_KINDS = ['tags', 'bidi', 'invisible'] as const;
export type ScanKind = (typeof HIDDEN_SCAN_KINDS)[number] | 'homoglyph' | 'steering' | 'unchecked';
export interface ScanFinding { kind: ScanKind; count: number; at: number; line: number; reason: string }
export const isHiddenFinding = (f: ScanFinding): boolean => (HIDDEN_SCAN_KINDS as readonly string[]).includes(f.kind);
export interface TextCheckResponse { findings: ScanFinding[]; clean: string }

export const SESSION_STAGES = ['explore', 'plan', 'build', 'review', 'write'] as const;
export type SessionStage = (typeof SESSION_STAGES)[number];
// failure: why a failed session failed, or which limit stopped a limited one.
export type SessionSummary = Omit<SessionRecord, 'events'> & { lastResult: ResultEvent | null; costUsd: number | null; pendingApprovals: number; eventCount: number; failure: string | null; stop: 'confirmed' | 'unconfirmed' | null;
  // Skills given to the session whose SKILL.md a tool call named: read by the agent, which is not the same as followed.
  skillsOpened: string[];
  // Distinct files its file tools reported writing; commands that write files are not counted.
  filesWritten: number;
  unanswered?: boolean;
};
// The plans a session asked to leave plan mode with, kept outside the project; n counts from 1.
export interface SessionPlan { n: number; at: string; state: ApprovalState }
export interface SessionPlansResponse { plans: SessionPlan[] }
export interface SessionPlanResponse { n: number; text: string }
export interface SessionsResponse { sessions: SessionSummary[] }
// costUsd is null when no session of the task reported a cost; sessions counts the handoff chain.
export interface TaskSpend { costUsd: number | null; sessions: number }
// costUsd: this session's own spend, as in the list; taskSpend: the whole handoff chain.
export interface SessionResponse { session: SessionRecord & { costUsd?: number | null }; provider: ProviderDescriptor | null; taskSpend?: TaskSpend }

// Voice input, bypass-permission requests and runtime handoff.
// POST /api/voice/transcribe takes the raw recording as its body; 503 when no transcription service is set up.
export interface VoiceTranscript { text: string; segments: AgentTranscriptSegment[]; language: string | null }
// GET /api/voice/config: how the page records and which local voices are set up. POST /api/voice/speak {text, lang} answers audio/wav, 503 without a voice.
export interface VoiceSettings {
  silenceMs: number; silenceLevel: number; noSpeechMs: number; partialMs: number; bargeIn: boolean; idleRounds: number; stopPhrases: string[];
  speaks: { ar: boolean; en: boolean };
}
// GET /api/voice/status: what is installed for the Voice section of Settings. File names only, never folders.
// none: nothing to offer. offer: ERZA can download it on a yes. bytes is the whole download.
export interface SpeechState { phase: 'none' | 'offer' | 'downloading' | 'starting' | 'ready' | 'failed'; percent: number; bytes: number; error: string | null }
export interface VoiceStatus {
  whisper: { managed: boolean; model: string | null; models: string[] };
  piper: { bin: boolean; ar: boolean; en: boolean };
  replyVoice: 'piper' | 'browser';
  transcription: 'ready' | 'not-set-up' | 'unreachable' | 'preparing';
  speech: SpeechState;
}
// POST /api/voice/speech/setup: from the ERZA page on this computer only; downloads and starts speech-to-text, answers a SpeechState.
// confirmDangerous: required (409 otherwise) when the mode, or the session's stored mode on continue, is dangerous.
export interface SessionStartRequest { projectId: string; provider: string; prompt: string; mode?: string; skills?: string[]; mcp?: string[]; stage?: SessionStage | null; isolate?: boolean; confirmDangerous?: boolean }
export interface SessionContinueRequest { prompt: string; confirmDangerous?: boolean }
// POST /api/sessions/:id/handoff: a new session in the same project on another runtime, told what the first one did.
export interface SessionHandoffRequest { provider: string; mode: string; prompt?: string; confirmDangerous?: boolean }
export interface SessionCreatedResponse { session: SessionRecord }
