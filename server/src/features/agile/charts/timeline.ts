import type { CardStatus } from '../../../../../contracts/board.ts';
import type { WorkRecord } from '../../board/index.ts';

export function staysOf(rec: WorkRecord, now: number): { status: string; ms: number }[] {
  const out: { status: string; ms: number }[] = [];
  let status: string = rec.moves[0]?.from ?? rec.card.status;
  let since = Date.parse(rec.card.createdAt);
  for (const m of rec.moves) { const at = Date.parse(m.at); out.push({ status, ms: at - since }); status = m.to; since = at; }
  out.push({ status, ms: (rec.card.doneAt ? Date.parse(rec.card.doneAt) : now) - since });
  return out;
}

export function statusAt(rec: WorkRecord, t: number): CardStatus | null {
  if (t < Date.parse(rec.card.createdAt)) return null;
  let status: CardStatus = rec.moves[0]?.from ?? rec.card.status;
  for (const m of rec.moves) { if (Date.parse(m.at) > t) break; status = m.to; }
  return status;
}
