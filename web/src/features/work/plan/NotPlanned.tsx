import { useState } from 'react';
import type { BoardCardRow } from '../../../../../contracts/board.ts';
import type { CardCost } from '../../../../../contracts/estimate.ts';
import type { Iteration } from '../../../../../contracts/iterations.ts';
import { Button, Filter, Notice } from '../../../shared/ui.tsx';
import { iterationsApi } from '../iterationsApi.ts';
import { BigJobChip, CardLink, CostFigures, type WorkLinks } from '../nav/index.ts';

export function NotPlanned({ projectId, prefix, cards, rounds, next, costs, links, changed }: {
  projectId: string; prefix: string; cards: BoardCardRow[]; rounds: Iteration[]; next: Iteration | null; costs: Map<string, CardCost>; links: WorkLinks; changed: () => Promise<unknown>;
}) {
  const [job, setJob] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const taken = new Set(rounds.filter((r) => r.state !== 'closed').flatMap((r) => r.cardIds));
  const free = cards.filter((c) => c.kind === 'card' && (c.status === 'backlog' || c.status === 'todo') && !taken.has(c.id));
  const jobs = [...new Map(free.flatMap((c) => links.job(c) ?? []).map((j) => [j.id, j.title])).entries()].map(([value, label]) => ({ value, label }));
  const shown = job ? free.filter((c) => c.parentId === job) : free;
  const add = async (id: string) => {
    if (!next) return;
    setBusy(id); setError(null);
    try { await iterationsApi.patch(projectId, next.id, { version: next.version, cardIds: [...next.cardIds, id] }); await changed(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <section aria-label="Not planned yet" className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-heading font-semibold">Not planned yet <span className="font-normal text-faint">{free.length}</span></h2>
        {jobs.length > 0 && <Filter label="Big job" value={job} onChange={setJob} options={jobs} all="Any big job" />}
      </div>
      {error && <Notice tone="bad" title="The card was not added">{error}</Notice>}
      {free.length === 0 && <p className="text-note text-muted">Every card that has not started is in a round.</p>}
      {shown.length > 0 && (
        <ul className="divide-y divide-rule surface rounded-panel">
          {shown.map((c) => {
            const j = links.job(c);
            return (
              <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-body">
                <CardLink projectId={projectId} prefix={prefix} card={c} />
                {j && <BigJobChip projectId={projectId} job={j} />}
                <span className="ms-auto flex items-baseline gap-3">
                  <CostFigures cost={costs.get(c.id)} />
                  <Button disabled={!next || busy !== null} busy={busy === c.id} aria-label={`Add ${prefix}-${c.number} to the round`} onClick={() => void add(c.id)}>Add to round</Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {!next && free.length > 0 && <p className="text-note text-muted">Plan a round above, then add cards to it.</p>}
    </section>
  );
}
