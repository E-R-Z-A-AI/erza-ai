import { useState } from 'react';
import type { ProjectListItem } from '../../../../../contracts/api.ts';
import type { CarryProposal, CarryReason } from '../../../../../contracts/iterations.ts';
import { Bidi, Button, Notice, Skeleton } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { carryPath, iterationsApi } from '../iterationsApi.ts';
import { WorkPage, workHref } from '../nav/index.ts';
import { prefixOf } from '../prefix.ts';
import { useWorkCards } from '../useWorkCards.ts';
import { useRounds } from './useRounds.ts';

const REASON_WORDS: Record<CarryReason, string> = { 'in-review': 'waiting for your review', blocked: 'blocked', 'not-started': 'not started', 'in-progress': 'in progress' };

type Choice = 'carry' | 'backlog';

export function FinishRoundPage({ project, id }: { project: ProjectListItem; id: string }) {
  const rounds = useRounds(project.id);
  const board = useWorkCards(project.id);
  const round = rounds.items.find((r) => r.id === id) ?? null;
  const proposal = useResource<CarryProposal>(round && (round.state === 'ended' || round.state === 'active') ? carryPath(project.id, id) : null);
  const [picked, setPicked] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prefix = prefixOf(project.name);
  const here = workHref(project.id, 'rounds', id);
  const back = { href: here, label: 'The round' };
  const p = proposal.data;
  if (!round || round.state === 'closed' || round.state === 'planned') return <WorkPage projectId={project.id} page="rounds" title="Finish round" back={back}>{rounds.loaded ? <Notice tone="warn" title="This round cannot be finished">Only a running or ended round can be finished.</Notice> : <Skeleton rows={2} />}</WorkPage>;
  if (!p) return <WorkPage projectId={project.id} page="rounds" title="Finish round" back={back}>{proposal.error ? <Notice tone="bad" title="The carry-over could not be worked out" onRetry={() => void proposal.reload()}>{proposal.error}</Notice> : <Skeleton rows={2} />}</WorkPage>;
  const next = rounds.items.find((r) => r.id !== id && r.state === 'planned')?.name ?? null;
  const toNext = p.carryOver.to.kind === 'iteration';
  const target = toNext ? `Next round${next ? `: ${next}` : ''}` : 'Back to the backlog';
  const unfinished = [...p.carryOver.cardIds, ...p.staying];
  const choice = (cardId: string): Choice => picked[cardId] ?? (toNext && p.carryOver.cardIds.includes(cardId) ? 'carry' : 'backlog');
  const finish = async () => {
    setBusy(true); setError(null);
    try {
      await iterationsApi.close(project.id, id, { to: p.carryOver.to, reason: p.carryOver.reason, cardIds: unfinished.filter((c) => choice(c) === 'carry'), release: unfinished.filter((c) => choice(c) === 'backlog') });
      window.location.hash = here;
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <WorkPage projectId={project.id} page="rounds" back={back} title="Finish round" sub={<>Decide where each unfinished card goes in <Bidi>{round.name}</Bidi>. Nothing moves until you press Finish round.</>}
      action={<><Button tone="quiet" onClick={() => { window.location.hash = here; }}>Not now</Button><Button tone="primary" busy={busy} onClick={() => void finish()}>Finish round</Button></>}>
      {error && <Notice tone="bad" title="The round was not finished">{error}</Notice>}
      {unfinished.length === 0 && <p className="text-body text-muted">Every card in this round is approved. There is nothing to carry over.</p>}
      {unfinished.length > 0 && (
        <ul aria-label="Unfinished cards" className="divide-y divide-rule surface rounded-panel">
          {unfinished.map((cardId) => {
            const c = board.cards.find((x) => x.id === cardId);
            return (
              <li key={cardId} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-body">
                <span className="min-w-0 flex-1">{c ? <><span className="font-mono text-meta text-faint">{prefix}-{c.number}</span> <Bidi>{c.title}</Bidi></> : 'A card'} <span className="text-note text-muted">({REASON_WORDS[p.carryOver.reason[cardId]]})</span></span>
                <select aria-label={`Where ${c?.title ?? 'this card'} goes`} value={choice(cardId)} onChange={(e) => setPicked((s) => ({ ...s, [cardId]: e.target.value as Choice }))} className="h-9 rounded-[14px] border border-field bg-paper px-3 text-body text-ink">
                  {toNext && <option value="carry">{target}</option>}
                  <option value="backlog">Back to the backlog</option>
                </select>
              </li>
            );
          })}
        </ul>
      )}
      {p.staying.length > 0 && <p className="text-note text-muted">Cards waiting for your review keep that status when they leave the round.</p>}
    </WorkPage>
  );
}
