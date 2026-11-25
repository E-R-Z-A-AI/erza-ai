import { randomUUID } from 'node:crypto';
import type { SessionEvent, SessionRecord } from '../../../../contracts/api.ts';

export const SAMPLE_PROVIDER = 'sample';
const MINUTE = 60_000;

interface Script { title: string; ask: string; says: string; file: string; ran: string; cost: number; ago: number }

const SCRIPTS: Script[] = [
  { title: 'Add order totals with tax', ask: 'Add a totalOf function that sums the items and adds tax.', says: 'I added totalOf to src/orders.ts: it sums the menu prices, applies the tax rate and rounds once at the end.', file: 'src/orders.ts', ran: 'Edited src/orders.ts', cost: 0.31, ago: 3 * 24 * 60 },
  { title: 'Fix the rounding on split bills', ask: 'Split bills are a cent off. Find out why.', says: 'Each share was rounded on its own. Rounding the total once and giving the remainder to the last share fixes it.', file: 'src/orders.ts', ran: 'Edited src/orders.ts', cost: 0.18, ago: 2 * 24 * 60 },
  { title: 'Draft the weekly menu notes', ask: 'Write short notes for the new weekly menu.', says: 'Notes drafted: three lines per item, prices first, allergens last.', file: 'README.md', ran: 'Edited README.md', cost: 0.09, ago: 24 * 60 },
];

export function recordedSessions(project: { id: string; name: string; path: string }, now = Date.now()): SessionRecord[] {
  return SCRIPTS.map((s) => {
    const start = now - s.ago * MINUTE;
    let seq = 0;
    const at = (n: number) => new Date(start + n * MINUTE).toISOString();
    const event = (minute: number, body: object): SessionEvent => ({ ...body, seq: ++seq, at: at(minute), turn: 1 }) as SessionEvent;
    const id = randomUUID();
    return {
      id, provider: SAMPLE_PROVIDER, projectId: project.id, projectName: project.name, root: project.path, title: s.title, status: 'completed',
      createdAt: at(0), updatedAt: at(4), providerSessionId: null, model: null, mode: 'recorded', turn: 1, droppedEvents: 0, sample: true,
      events: [
        event(0, { kind: 'prompt', text: s.ask }),
        event(1, { kind: 'tool', phase: 'call', toolId: `${id}-1`, name: 'Edit', summary: s.ran, paths: [s.file] }),
        event(2, { kind: 'tool', phase: 'result', toolId: `${id}-1`, name: 'Edit', summary: s.ran, output: 'Recorded sample output.' }),
        event(3, { kind: 'text', text: s.says }),
        event(4, { kind: 'result', ok: true, subtype: 'success', turns: 1, costUsd: s.cost, durationMs: 4 * MINUTE, text: s.says }),
        event(4, { kind: 'status', status: 'completed' }),
      ],
    } satisfies SessionRecord;
  });
}
