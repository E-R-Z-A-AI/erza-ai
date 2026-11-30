import { ListTree, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { BoardCard, BoardCardRow } from '../../../../contracts/board.ts';
import type { ProposalsResponse } from '../../../../contracts/board-proposals.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { Button, Details, INPUT } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { boardApi, proposalsPath } from './boardApi.ts';
import { ProposalReview } from './ProposalReview.tsx';

const LIVE = ['inbox-changed', 'board-changed'] as const;

// ERZA's open proposals: on a card, the ones about it and Write it up; on the board, the rest and Break into cards.
export function ProposalList({ projectId, card, rows, prefix, open, changed, goalAsked = false, onGoalDone }: {
  projectId: string; card?: BoardCard; rows: BoardCardRow[]; prefix: string; open?: (id: string) => void; changed: () => Promise<unknown>;
  // On the board, where the settings panel asks for a goal to break down.
  goalAsked?: boolean; onGoalDone?: () => void;
}) {
  const list = useResource<ProposalsResponse>(proposalsPath(projectId));
  useLiveRefresh(LIVE, () => { void list.reload(); });
  const [goal, setGoal] = useState('');
  const [own, setOwn] = useState(false);
  const asking = own || goalAsked;
  const setAsking = (on: boolean) => { setOwn(on); if (!on) onGoalDone?.(); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = (list.data?.proposals ?? []).filter((p) => !card || p.cardId === card.id);
  const refresh = () => Promise.all([list.reload(), changed()]);
  const ask = async (call: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await call(); setGoal(''); setAsking(false); await refresh(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  if (!card && !shown.length && !asking) return null;

  const body = (
    <section aria-label="ERZA's proposals" className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {shown.length > 0 && <h3 className="text-label font-medium text-faint">ERZA proposes · nothing changes until you apply</h3>}
        {card && card.status !== 'done' && <Button tone="quiet" icon={Sparkles} busy={busy} onClick={() => void ask(() => boardApi.writeUp(projectId, card.id))}>Write it up</Button>}
        {card && card.status !== 'done' && !card.parentId && <Button tone="quiet" icon={ListTree} onClick={() => setAsking(!asking)}>Break into cards</Button>}
      </div>
      {asking && (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (goal.trim()) void ask(() => boardApi.breakdown(projectId, goal.trim(), card?.id)); }}>
          <label className="min-w-0 flex-[1_1_14rem]"><span className="sr-only">Goal</span>
            <input value={goal} dir="auto" onChange={(e) => setGoal(e.target.value)} placeholder={card ? 'What should these cards achieve?' : 'A goal to break into cards'} className={INPUT} />
          </label>
          <Button type="submit" tone="primary" busy={busy} disabled={!goal.trim()}>Propose cards</Button>
          <Button tone="quiet" onClick={() => setAsking(false)}>Cancel</Button>
        </form>
      )}
      {error && <p role="alert" className="text-note text-bad break-words">{error}</p>}
      {shown.length > 0 && (
        <ul className="space-y-2">
          {shown.map((p) => <ProposalReview key={`${p.id}-${p.payload && 'stage' in p.payload ? p.payload.stage : ''}`} projectId={projectId} p={p} rows={rows} prefix={prefix} open={open} changed={refresh} />)}
        </ul>
      )}
    </section>
  );
  if (card || !shown.length) return body;
  // On the board a suggestion is one line until opened, so the cards lead.
  return <Details className="border-0 pt-0" label={`ERZA suggests ${shown.length === 1 ? '1 change' : `${shown.length} changes`}`} open={asking || undefined}>{body}</Details>;
}
