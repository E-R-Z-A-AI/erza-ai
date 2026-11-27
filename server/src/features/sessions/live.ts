import type { PersonaDeniable, RunCeiling, SessionEvent, SessionRecord } from '../../../../contracts/api.ts';
import type { SandboxStamp } from '../../../../contracts/sandbox.ts';
import type { DataGuard } from '../data-guard/index.ts';
import type { ApprovalDecision, ProfileLaunch, SessionGrant, SessionSkill, TurnContext } from './providers/types.ts';
import type { TurnEstimate } from './live-cost.ts';
import type { WrittenPaths } from './written-paths.ts';

// What the effective policy says for one turn, read when the turn starts.
export interface TurnPolicy { deniedTiers: readonly PersonaDeniable[]; dataGuard: { on: boolean; mode: 'block' | 'warn' }; approvalRequired?: readonly string[]; egressHosts?: { allow: string[] | null; deny: string[] } }

// A session as the manager holds it while ERZA runs: the saved record and what only lives in memory.
export interface Live {
  record: SessionRecord;
  abort: AbortController | null;
  approvals: Map<string, { resolve: (d: ApprovalDecision) => void; timer: NodeJS.Timeout; detach: () => void; grant?: SessionGrant }>;
  listeners: Set<(event: SessionEvent) => void>;
  // Kept from the start for every turn: a Continue does not change which skills the session has.
  skills?: SessionSkill[];
  keepRuntimeMcp?: boolean;
  launch?: ProfileLaunch;
  study?: boolean;
  // Keys the person allowed for the rest of the session; held in memory, so a bridge restart asks again.
  grants: Set<string>;
  guard: DataGuard;
  written: WrittenPaths;
  bridged?: string[];
  proxyRules?: Record<string, Record<string, 'allow' | 'deny'>>;
  ceiling?: RunCeiling;
  // A workflow session's own wait for an answer, and the time this turn spent waiting.
  approvalWaitMs?: number;
  waitedMs?: number;
  waitingSince?: number;
  // The sandbox a workflow step's continued turn must reattach identically; any difference ends the turn before it starts.
  pinnedSandbox?: SandboxStamp;
  turn?: Promise<void>;
  // Set when the time ceiling cancelled the turn, so it ends as limited and not as cancelled.
  limit?: string;
  // Set when the task's budget was reached by the turn that just ended; the turn then settles as limited.
  overBudget?: string;
  // Refusals by ERZA's own checks in the running turn; the breaker stops the turn at the setting.
  refusals?: number;
  // Hosts ERZA's network proxy has refused in this session, so each is audited and shown once.
  egressRefused?: Set<string>;
  // The runtime moved the session into a mode that acts without asking while it ran unsandboxed; the next turn must be sandboxed or refused.
  escalated?: boolean;
  // The session's one log line about the project's Bypass setting has been written.
  bypassSaid?: boolean;
  estimate?: TurnEstimate;
  // What the last cost event said, so a small rise does not add an event.
  costShown?: number | null;
  // The open turn's way to ask the person, for a check ERZA itself runs on the session's behalf.
  ask?: TurnContext['requestApproval'];
}

export const waitedOf = (live: Live): number => (live.waitedMs ?? 0) + (live.waitingSince === undefined ? 0 : Date.now() - live.waitingSince);
