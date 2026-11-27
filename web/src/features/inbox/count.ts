import type { InboxResponse } from '../../../../contracts/api.ts';

// The one "needs you" number: what the server counts beyond the page it sent, plus what is still listed here.
// The rail badge, the phone tab, the Inbox and Home's greeting all read it.
export const needsYouCount = (total: number, sent: number, listed: number): number => Math.max(0, total - sent + listed);

// The per-kind counts the server sent, less the items settled in this tab that wait out their Undo.
export function countsWithout(data: InboxResponse, held: ReadonlySet<string>): InboxResponse['counts'] {
  const out = { ...data.counts };
  for (const i of data.items) if (held.has(i.id)) out[i.kind] = Math.max(0, out[i.kind] - 1);
  return out;
}
