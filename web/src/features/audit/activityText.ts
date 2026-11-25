import type { AuditRow } from '../../../../contracts/api.ts';
import { DAY_MS } from '../../shared/time.ts';

export const RANGES = [{ value: 'today', label: 'Today', days: 1 }, { value: 'week', label: 'Last 7 days', days: 7 }, { value: 'month', label: 'Last 30 days', days: 30 }] as const;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const VERB: Record<string, string> = { read: 'opened', change: 'changed' };
const OLD_WORDS: Record<string, string> = { session: 'chat', sessions: 'chats', Session: 'Chat', Sessions: 'Chats', registered: 'added' };
const plainWords = (s: string) => s.replace(/\b(?:[Ss]essions?|registered)\b/g, (w) => OLD_WORDS[w]!);
// A code-style name such as "agents.change" reads as words.
export const actionWords = (action: string): string => {
  const [area, verb, ...rest] = action.split('.');
  return plainWords(!verb || action.includes(' ') ? action : [area, VERB[verb] ?? verb, ...rest].join(' ').replace(/-/g, ' '));
};

// One plain sentence: what happened, where, and the result when it adds something the action does not already say.
export function sentenceOf(row: Pick<AuditRow, 'action' | 'outcome'>, projectName: string | null): string {
  const outcome = plainWords(row.outcome.trim());
  const said = actionWords(row.action);
  const telling = outcome && outcome.toLowerCase() !== 'ok' && !said.toLowerCase().includes(outcome.toLowerCase());
  return `${capital(said)}${projectName ? ` in ${projectName}` : ''}${telling ? `: ${outcome}` : ''}.`;
}

// "Today" starts at local midnight; the longer ranges count whole days back from it.
export function inRange(iso: string, range: string, now: Date): boolean {
  const days = RANGES.find((r) => r.value === range)?.days;
  if (!days) return true;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - (days - 1) * DAY_MS;
  return new Date(iso).getTime() >= start;
}

export const matches = (row: AuditRow, projectName: string | null, needle: string): boolean =>
  !needle || [row.action, row.outcome, row.detail, row.area, projectName ?? ''].join(' ').toLocaleLowerCase().includes(needle);
