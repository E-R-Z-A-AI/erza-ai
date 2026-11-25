import type { CardStatus } from '../../../../contracts/board.ts';

export interface Split { approved: number; waiting: number; working: number; rest: number }

export function splitOf(statuses: readonly CardStatus[]): Split {
  const s: Split = { approved: 0, waiting: 0, working: 0, rest: 0 };
  for (const st of statuses) {
    if (st === 'done') s.approved++;
    else if (st === 'in_review') s.waiting++;
    else if (st === 'in_progress') s.working++;
    else s.rest++;
  }
  return s;
}

export const splitTotal = (s: Split): number => s.approved + s.waiting + s.working + s.rest;

export function splitSentence(s: Split): string {
  const total = splitTotal(s);
  if (!total) return 'No cards yet';
  const parts = [`${s.approved} of ${total} approved`];
  if (s.waiting) parts.push(`${s.waiting} waiting for you`);
  if (s.working) parts.push(`${s.working} working`);
  if (s.rest) parts.push(`${s.rest} not started`);
  return parts.join(', ');
}
