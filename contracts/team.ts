import type { EvidenceCommand } from './evidence.ts';
import type { IsolationState } from './isolation.ts';
import type { SessionStatus } from './sessions.ts';

// A persona a workflow step may ask (advisor, reads only) or hand work to (worker). ownLimits: the person approved it to work under its own limits instead of also carrying the lead's.
export interface TeamMember { personaId: string; name: string; role: 'worker' | 'advisor'; writes: string[]; ownLimits?: boolean }
// budget: the most tasks the lead may start in the run. allowDangerousChildren: counts only while the lead itself runs in a dangerous mode.
// members: set by a workflow step, absent for a team started from chat. budgetUsd: what the lead and its children may spend together.
export interface TeamSettings { maxParallel: number; allowedProfiles: string[]; isolateChildren: boolean; budget: number; allowDangerousChildren: boolean; members?: TeamMember[]; budgetUsd?: number }
export interface TeamTask {
  id: string; sessionId: string; title: string; profileId: string; provider: string; model: string | null; status: SessionStatus;
  createdAt: string; updatedAt: string; pendingApprovals: number; isolated: boolean; summary: string | null; failure: string | null;
  writes: string[]; doneWhen: string | null;
  // Set once the child settles with a done-when line; passed is false for anything but a completed child whose line was met.
  doneWhenCheck: { state: 'met' | 'not met' | 'could not be checked'; reason: string; costUsd: number | null } | null; passed: boolean;
}
export interface TeamTaskResult {
  task: TeamTask; report: { notice: string; text: string | null }; truncated: boolean;
  evidence: { commands: number; failed: number; recent: EvidenceCommand[] };
  changedFiles: { path: string; added: number | null; removed: number | null }[];
  review: { branch: string; state: IsolationState; uncommitted: number; truncated: boolean } | null;
}
export interface TeamResponse { team: TeamSettings; tasks: TeamTask[] }
