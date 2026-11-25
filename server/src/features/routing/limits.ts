import type { SessionSummary } from '../../../../contracts/api.ts';

type IsLimit = (text: string) => boolean;
const UNITS: Record<string, number> = { day: 86_400_000, hour: 3_600_000, minute: 60_000 };

// When a limit message says it ends: "…|<unix seconds>" (Claude), "try again in 4 days 3 hours", "try again at Nov 16th, 2026 9:41 AM", "resets 3pm".
export function limitEnds(text: string, at: Date): Date | null {
  const epoch = /\|(\d{10})\b/.exec(text);
  if (epoch) return new Date(Number(epoch[1]) * 1000);
  const span = /(?:try again|resets?)\s+in\s+((?:\d+\s*(?:days?|hours?|minutes?)[\s,and]*)+)/i.exec(text);
  if (span) return new Date(at.getTime() + [...span[1].matchAll(/(\d+)\s*(day|hour|minute)/gi)].reduce((ms, m) => ms + Number(m[1]) * UNITS[m[2].toLowerCase()], 0));
  const when = /(?:try again|resets?)\s+(?:at|after|on)?\s*([^.\n|·]{1,60})/i.exec(text)?.[1].replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/(\d)(am|pm)\b/i, '$1 $2').trim();
  if (!when) return null;
  const full = Date.parse(when);
  if (!Number.isNaN(full)) return new Date(full);
  const time = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(when);
  if (!time) return null;
  const half = time[3]?.toLowerCase();
  const hours = half === 'pm' ? (Number(time[1]) % 12) + 12 : half === 'am' ? Number(time[1]) % 12 : Number(time[1]);
  const end = new Date(at);
  end.setHours(hours, Number(time[2] ?? 0), 0, 0);
  if (end <= at) end.setDate(end.getDate() + 1);
  return end;
}

// The newest finished session a runtime ran on the person's own account says whether its limit was reached; a later
// success clears it. holdMs: how long a limit that names no end is assumed to last.
export function lastLimit(sessions: SessionSummary[], runtime: string, isLimit: IsLimit, now: Date, holdMs: number): { until: Date; assumed: boolean } | null {
  const own = (s: SessionSummary) => s.provider === runtime && (!s.profileId || s.profileId === runtime || s.profileId.startsWith(`${runtime}:`));
  const last = sessions.filter((s) => own(s) && ['completed', 'failed', 'limited'].includes(s.status)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!last || last.status === 'completed' || !last.failure || !isLimit(last.failure)) return null;
  const at = new Date(last.updatedAt);
  const named = limitEnds(last.failure, at);
  const until = named ?? new Date(at.getTime() + holdMs);
  return until > now ? { until, assumed: !named } : null;
}
