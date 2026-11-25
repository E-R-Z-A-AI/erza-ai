import { isActiveSession, isRunningSession, type DashboardActivity } from '../../../../contracts/api.ts';
import type { SessionDigest } from './digest.ts';

const unanswered = (d: SessionDigest) => d.approvals.filter((a) => a.by === null && a.askedAt !== null).map((a) => a.askedAt!);

// What runs now and how long the oldest unanswered request has waited for the person; a chat waiting on one is not running.
export function nowSection(digests: SessionDigest[]): DashboardActivity['now'] {
  const active = digests.filter((d) => isActiveSession(d.status));
  const asks = active.flatMap(unanswered);
  const running = active.filter((d) => isRunningSession({ status: d.status, pendingApprovals: unanswered(d).length }));
  return {
    running: running.length,
    waiting: asks.length,
    waitingSince: asks.length ? new Date(Math.min(...asks)).toISOString() : null,
    projects: [...new Set(running.map((d) => d.projectId))],
  };
}
