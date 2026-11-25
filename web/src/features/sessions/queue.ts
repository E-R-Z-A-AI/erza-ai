import type { SessionStatus } from '../../../../contracts/api.ts';

export type HoldReason = 'failed' | 'cancelled' | 'interrupted' | 'approval' | 'away' | 'unsent';
export interface Queue { items: string[]; held: HoldReason | null }

export const EMPTY_QUEUE: Queue = { items: [], held: null };

export const HOLD_TEXT: Record<HoldReason, string> = {
  failed: 'The turn failed, so this was not sent.',
  cancelled: 'The turn was stopped, so this was not sent.',
  interrupted: 'ERZA stopped during the turn, so this was not sent.',
  approval: 'The agent asked for your approval, so this will not be sent by itself.',
  away: 'The turn ended while this conversation was closed, so this was not sent.',
  unsent: 'The turn finished, but this was not sent.',
};

export function enqueue(q: Queue, text: string, limit: number): Queue {
  return text.trim() && q.items.length < limit ? { ...q, items: [...q.items, text] } : q;
}

export function removeAt(q: Queue, index: number): Queue {
  const items = q.items.filter((_, i) => i !== index);
  return items.length ? { ...q, items } : EMPTY_QUEUE;
}

// Back into the composer, ahead of whatever is already typed there.
export function editBack(q: Queue, index: number, draft: string): { queue: Queue; draft: string } {
  const text = q.items[index];
  if (text === undefined) return { queue: q, draft };
  return { queue: removeAt(q, index), draft: draft.trim() ? `${text}\n\n${draft}` : text };
}

export function hold(q: Queue, reason: HoldReason): Queue {
  return q.items.length && !q.held ? { ...q, held: reason } : q;
}

export const joinQueue = (q: Queue): string => q.items.join('\n\n');

// After a send of the queue succeeds; lines queued while it was in flight stay, waiting on the new turn.
export function dropSent(q: Queue, sent: string): Queue {
  for (let k = 1; k <= q.items.length; k++) {
    if (q.items.slice(0, k).join('\n\n') === sent) return k === q.items.length ? EMPTY_QUEUE : { items: q.items.slice(k), held: null };
  }
  return q;
}

// watched: the turn was seen running in this view; one that ended out of sight never sends by itself.
// A drained queue stays held as unsent until the send succeeds, so a failed send keeps it.
export function turnEnded(q: Queue, status: SessionStatus, watched: boolean): { queue: Queue; send: string | null } {
  if (!q.items.length || q.held) return { queue: q, send: null };
  if (status === 'completed') return watched ? { queue: hold(q, 'unsent'), send: joinQueue(q) } : { queue: hold(q, 'away'), send: null };
  return { queue: hold(q, status === 'limited' ? 'cancelled' : status === 'failed' || status === 'cancelled' || status === 'interrupted' ? status : 'unsent'), send: null };
}

export const encodeQueue = (q: Queue): string => (q.items.length ? JSON.stringify(q) : '');

export function decodeQueue(raw: string): Queue {
  try {
    const v = JSON.parse(raw) as Partial<Queue>;
    const items = Array.isArray(v.items) ? v.items.filter((t): t is string => typeof t === 'string' && t.trim() !== '') : [];
    const held = typeof v.held === 'string' && Object.hasOwn(HOLD_TEXT, v.held) ? v.held : null;
    return items.length ? { items, held } : EMPTY_QUEUE;
  } catch { return EMPTY_QUEUE; }
}
