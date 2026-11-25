import type { OutcomeSignal } from '../../../../contracts/api.ts';

export function signalFor(prev: string | undefined, next: string): OutcomeSignal | null {
  if (prev === 'in_review' && next === 'done') return 'approved';
  if (prev === 'in_review' && next !== 'removed') return 'review-rejected';
  if (prev === 'done' && next !== 'done' && next !== 'removed') return 'reopened';
  return null;
}

// Quality signals from the board: a card sent back from review, reopened after done, or approved. The status before is kept here, as the event carries only the new one.
export function cardSignals(note: (sessionId: string, signal: OutcomeSignal) => void, latestSession: (projectId: string, cardId: string) => Promise<string | undefined>): (e: { projectId: string; cardId: string; status: string }) => void {
  const last = new Map<string, string>();
  return ({ projectId, cardId, status }) => {
    const signal = signalFor(last.get(cardId), status);
    last.set(cardId, status);
    if (!signal) return;
    void latestSession(projectId, cardId).then((sid) => { if (sid) note(sid, signal); }).catch(() => {});
  };
}
