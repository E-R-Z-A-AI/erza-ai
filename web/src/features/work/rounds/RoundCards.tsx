import type { BoardCardRow } from '../../../../../contracts/board.ts';
import type { CardCost } from '../../../../../contracts/estimate.ts';
import { BigJobChip, CardLink, CostFigures, type WorkLinks } from '../nav/index.ts';

const GROUPS: { title: string; holds: (c: BoardCardRow) => boolean }[] = [
  { title: 'Waiting for you', holds: (c) => c.status === 'in_review' },
  { title: 'Working now', holds: (c) => c.status === 'in_progress' },
  { title: 'Not started', holds: (c) => c.status === 'todo' || c.status === 'backlog' || c.status === 'blocked' },
  { title: 'Approved', holds: (c) => c.status === 'done' },
];

export function RoundCards({ projectId, prefix, cards, costs, links }: { projectId: string; prefix: string; cards: BoardCardRow[]; costs: Map<string, CardCost>; links: WorkLinks }) {
  if (cards.length === 0) return <p className="text-body text-muted">No cards in this round yet.</p>;
  return (
    <div className="space-y-6">
      {GROUPS.map((g) => {
        const rows = cards.filter(g.holds);
        return rows.length > 0 && (
          <section key={g.title} aria-label={g.title} className="space-y-1">
            <h2 className="text-body font-semibold">{g.title} <span className="font-normal text-faint">{rows.length}</span></h2>
            <ul className="divide-y divide-rule surface rounded-panel">
              {rows.map((c) => (
                <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-body">
                  <CardLink projectId={projectId} prefix={prefix} card={c} />
                  {links.job(c) && <BigJobChip projectId={projectId} job={links.job(c)!} />}
                  <span className="ms-auto"><CostFigures cost={costs.get(c.id)} /></span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
