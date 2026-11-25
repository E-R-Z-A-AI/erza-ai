import type { DigestSection } from '../../../../../contracts/rituals.ts';

export const SECTION_TITLE: Record<DigestSection['title'], string> = {
  'Agents did': 'Agents finished',
  'Waits on you': 'Waiting for you',
  Blocked: 'Stuck',
  Spend: 'Money',
  Limits: 'Limits',
};

const MINUTE = 60_000;

export function waitedWords(ms: number, stale: boolean): string {
  const minutes = Math.round(ms / MINUTE);
  const hours = Math.round(minutes / 60);
  const span = ms < MINUTE ? 'under a minute' : minutes < 60 ? `${minutes} min` : hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
  return `waiting ${span}${stale ? ', overdue' : ''}`;
}

export function sinceWords(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!(t > 0)) return 'Since the last summary';
  const day = new Date(t).toLocaleDateString(undefined, { weekday: 'long' });
  return now - t < 86_400_000 * 1.5 ? `Since ${new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : `Since ${day}`;
}
