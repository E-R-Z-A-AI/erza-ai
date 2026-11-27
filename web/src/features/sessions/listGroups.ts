import { isActiveSession, isWaitingSession, type SessionStatus } from '../../../../contracts/api.ts';
import { DAY_MS } from '../../shared/time.ts';

const WEEK_DAYS = 7;
const MONTH_DAYS = 30;

const startOfDay = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();

// Calendar days in local time, the way ChatGPT and Claude group a history.
export function dateGroup(iso: string, now: Date): string {
  const days = Math.floor((startOfDay(now) - startOfDay(new Date(iso))) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < WEEK_DAYS) return 'Previous 7 days';
  if (days < MONTH_DAYS) return 'Previous 30 days';
  return 'Older';
}

const ORDER = ['Pinned', 'Needs me', 'Running', 'Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Older'];

interface Listed { id: string; status: SessionStatus; updatedAt: string; pendingApprovals?: number }

// Pinned first (a pinned chat that waits for a decision is listed under Needs me), then those waiting for a decision, then running, then finished ones by the day they last changed; each keeps the order it came in.
export function groupConversations<T extends Listed>(sessions: T[], pinned: ReadonlySet<string>, now: Date): { title: string; sessions: T[] }[] {
  const groups = new Map<string, T[]>();
  const put = (title: string, s: T) => { const held = groups.get(title); if (held) held.push(s); else groups.set(title, [s]); };
  for (const s of sessions) if (pinned.has(s.id) && !isWaitingSession(s)) put('Pinned', s);
  for (const s of sessions) if ((!pinned.has(s.id) || isWaitingSession(s)) && isActiveSession(s.status)) put(isWaitingSession(s) ? 'Needs me' : 'Running', s);
  for (const s of sessions) if (!pinned.has(s.id) && !isActiveSession(s.status)) put(dateGroup(s.updatedAt, now), s);
  return ORDER.filter((title) => groups.has(title)).map((title) => ({ title, sessions: groups.get(title)! }));
}
