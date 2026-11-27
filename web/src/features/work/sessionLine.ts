import { isActiveSession, type SessionSummary } from '../../../../contracts/api.ts';
import { ticking } from '../../shared/format.ts';

// files: what every session on the card wrote, since a reviewing session writes none.
export function sessionLine(s: SessionSummary | undefined, now: number, files?: number): string | null {
  if (!s) return null;
  if (s.pendingApprovals > 0) return 'Waiting for your decision';
  if (isActiveSession(s.status)) return `Working for ${ticking(now - new Date(s.createdAt).getTime())}`;
  if (s.failure || s.status === 'failed') return 'The chat failed';
  const n = Math.max(s.filesWritten, files ?? 0);
  const changed = n ? `Changed ${n} file${n === 1 ? '' : 's'}` : 'No files changed';
  return `${changed}${s.costUsd ? ` · $${s.costUsd.toFixed(2)}` : ''}`;
}
