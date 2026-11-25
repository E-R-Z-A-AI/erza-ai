import { isActiveSession, type SessionSummary } from '../../../../contracts/api.ts';
import { ticking } from '../../shared/format.ts';

// What the card's latest session is doing or did, in a few words.
export function sessionLine(s: SessionSummary | undefined, now: number): string | null {
  if (!s) return null;
  if (s.pendingApprovals > 0) return 'Waiting for your decision';
  if (isActiveSession(s.status)) return `Working for ${ticking(now - new Date(s.createdAt).getTime())}`;
  if (s.failure || s.status === 'failed') return 'The chat failed';
  const files = s.filesWritten ? `Changed ${s.filesWritten} file${s.filesWritten === 1 ? '' : 's'}` : 'No files changed';
  return `${files}${s.costUsd ? ` · $${s.costUsd.toFixed(2)}` : ''}`;
}
