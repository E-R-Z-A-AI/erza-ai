import { useState } from 'react';
import type { BoardCardRow } from '../../../../../contracts/board.ts';
import type { CardCost } from '../../../../../contracts/estimate.ts';
import type { Iteration, IterationPlan } from '../../../../../contracts/iterations.ts';
import { ApiError } from '../../../shared/api.ts';
import { Bidi, Button, Notice } from '../../../shared/ui.tsx';
import { iterationsApi } from '../iterationsApi.ts';
import { CardLink, CostFigures, workHref } from '../nav/index.ts';
import { roundDates } from '../rounds/index.ts';
import { fitLine, startLabel } from './planWords.ts';

export function NextRound({ projectId, prefix, round, plan, cards, costs, changed }: {
  projectId: string; prefix: string; round: Iteration; plan: IterationPlan | null; cards: BoardCardRow[]; costs: Map<string, CardCost>; changed: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const mine = round.cardIds.flatMap((id) => cards.find((c) => c.id === id) ?? []).sort((a, b) => a.number - b.number);
  const run = async (key: string, work: () => Promise<void>) => { setBusy(key); setError(null); try { await work(); await changed(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); } };
  const takeOut = (id: string) => run(id, async () => { await iterationsApi.patch(projectId, round.id, { version: round.version, cardIds: round.cardIds.filter((x) => x !== id) }); });
  const start = () => run('start', async () => {
    try { await iterationsApi.commit(projectId, round.id, over || (plan !== null && plan.verdict !== 'within')); } catch (e) {
      if (e instanceof ApiError && e.code === 'over-capacity') { setOver(true); return; }
      throw e;
    }
    window.location.hash = workHref(projectId, 'rounds', round.id);
  });
  return (
    <section aria-label="Next round" className="space-y-4 surface rounded-panel p-4">
      <div className="space-y-1">
        <h2 className="text-heading font-semibold break-words"><Bidi>{round.name}</Bidi></h2>
        <p data-volatile className="text-note text-muted">{roundDates(round)}</p>
        {round.goal && <p className="text-note"><span className="font-medium">Goal:</span> <Bidi>{round.goal}</Bidi></p>}
      </div>
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {mine.length > 0 && (
        <ul aria-label="Cards in this round" className="divide-y divide-rule">
          {mine.map((c) => (
            <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-body">
              <CardLink projectId={projectId} prefix={prefix} card={c} />
              <span className="ms-auto flex items-baseline gap-3"><CostFigures cost={costs.get(c.id)} /><Button tone="quiet" disabled={busy !== null} busy={busy === c.id} aria-label={`Take ${prefix}-${c.number} out of the round`} onClick={() => void takeOut(c.id)}>Take out</Button></span>
            </li>
          ))}
        </ul>
      )}
      {plan && <p role="status" className="text-note text-muted">{fitLine(plan)}</p>}
      {over && <Notice tone="warn" title="This is over your limits">Starting anyway keeps the limits as they are. Only you do this.</Notice>}
      <Button tone="primary" disabled={busy !== null} busy={busy === 'start'} onClick={() => void start()}>{startLabel(plan, over)}</Button>
      <p className="text-note text-muted">Starting begins the round and fixes what it set out to do. Cards you add later show as changes.</p>
    </section>
  );
}
