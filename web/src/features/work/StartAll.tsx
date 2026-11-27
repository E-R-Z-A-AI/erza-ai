import { Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useResource } from '../../shared/useResource.ts';
import type { BoardCardRow, ReadyPlan } from '../../../../contracts/board.ts';
import { toast, toastError } from '../../shared/toast.tsx';
import { Button, Dialog, INPUT, cx } from '../../shared/ui.tsx';
import { boardApi } from './boardApi.ts';
import { readyCards } from './columns.ts';
import { readyPath, readyPlan } from './startCard.ts';
import { Uncommitted } from './Uncommitted.tsx';
import type { CardActions } from './useCardActions.ts';

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// Every to-do card with nothing in its way, each in its own copy, up to the limit the settings give; the rest stay in to do.
export function StartAll({ projectId, cards, actions, prefix, hasAgent, reload }: {
  projectId: string; cards: BoardCardRow[]; actions: CardActions; prefix: string; hasAgent: boolean; reload: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<ReadyPlan | null>(null);
  const ready = readyCards(cards);
  const listed = ready.length > 0 && hasAgent;
  const preview = useResource<ReadyPlan>(listed ? `${readyPath(projectId)}?preview=1` : null);
  const reloadPreview = preview.reload;
  const signature = `${ready.map((c) => c.id).join()}|${actions.queue?.count ?? ''}|${cards.filter((c) => c.status === 'in_progress').length}`;
  useEffect(() => { void reloadPreview(); }, [signature, reloadPreview]);
  if (!listed) return null;
  const startable = preview.data ? preview.data.start.length : ready.length;
  const held = preview.data?.skipped ?? [];
  const run = async (include?: boolean, given?: ReadyPlan) => {
    setBusy(true); setAsking(null);
    try {
      const plan = given ?? await readyPlan(projectId);
      if (plan.uncommitted > 0 && include === undefined) { setAsking(plan); return; }
      const left: string[] = plan.skipped.map((s) => s.reason);
      let started = 0;
      for (const id of plan.start) {
        const card = cards.find((c) => c.id === id) ?? (await boardApi.detail(projectId, id)).card;
        try { await actions.begin(card, false, include); started++; } catch (e) { left.push(`${prefix}-${card.number} did not start: ${(e as Error).message}`); }
      }
      await reload();
      toast({ tone: started ? 'ok' : 'bad', title: started ? `Started ${started} of ${plan.start.length + plan.skipped.length}` : 'Nothing was started', ...(left.length ? { detail: left.map(sentence).join('. ') + '.' } : {}) });
    } catch (e) { toastError('Start all ready did not work', e); } finally { setBusy(false); }
  };
  return (
    <>
      <Button icon={Play} busy={busy} disabled={startable === 0} onClick={() => actions.gate(() => void run())}>Start all ready ({startable})</Button>
      {held.length > 0 && <span className="max-w-md text-note text-muted" title={held.map((s) => s.reason).join('. ')}>{startable > 0 ? `${held.length} held back: ` : 'None can start now: '}{sentence(held[0].reason)}{held.length > 1 ? ` (and ${held.length - 1} more)` : ''}</span>}
      {asking && <Uncommitted count={asking.uncommitted} onChoose={(include) => void run(include, asking)} onCancel={() => setAsking(null)} />}
    </>
  );
}

export function UncommittedNotice({ actions }: { actions: CardActions }) {
  const u = actions.uncommitted;
  if (!u) return null;
  return <Uncommitted count={u.plan.uncommitted} onChoose={(include) => void actions.startNow(u.card, u.anyway, include, u.plan)} onCancel={actions.dismissUncommitted} />;
}

export function OpenEpicNotice({ actions }: { actions: CardActions }) {
  const c = actions.closing;
  if (!c) return null;
  return (
    <Dialog open title="This big job still has open cards" onClose={actions.dismissClosing}
      actions={<><Button tone="quiet" onClick={actions.dismissClosing}>Not yet</Button><Button tone="primary" onClick={() => void actions.done(c.card, true)}>Close it anyway</Button></>}>
      <p>{c.text}</p>
    </Dialog>
  );
}

export function RemoveNotice({ actions }: { actions: CardActions }) {
  const r = actions.removing;
  if (!r) return null;
  return (
    <Dialog open title="Other cards wait for this one" onClose={actions.dismissRemoving}
      actions={<><Button tone="quiet" onClick={actions.dismissRemoving}>Keep it</Button><Button tone="primary" onClick={() => void actions.remove(r.card, true)}>Remove anyway</Button></>}>
      <p>{r.text}</p>
    </Dialog>
  );
}

export function WaitingNotice({ actions }: { actions: CardActions }) {
  const w = actions.waiting;
  if (!w) return null;
  return (
    <Dialog open title={w.closed ? 'The kit task is closed' : 'This card is waiting'} onClose={actions.dismissWaiting}
      actions={<><Button tone="quiet" onClick={actions.dismissWaiting}>Not yet</Button><Button tone="primary" onClick={() => void actions.startAnyway(w.card)}>Start anyway</Button></>}>
      <p>{w.text}</p>
    </Dialog>
  );
}

// The person may start past a full limit with a reason; it is kept on the card and in the activity log.
export function LimitNotice({ actions }: { actions: CardActions }) {
  const l = actions.limited;
  const [reason, setReason] = useState('');
  if (!l) return null;
  const go = () => { if (reason.trim()) { const r = reason.trim(); setReason(''); void actions.startNow(l.card, false, undefined, undefined, r); } };
  return (
    <Dialog open title="Starting this would go past a limit" onClose={actions.dismissLimited}
      actions={<><Button tone="quiet" onClick={actions.dismissLimited}>Not now</Button><Button type="submit" form="start-anyway" tone="primary" disabled={!reason.trim()}>Start anyway</Button></>}>
      <form id="start-anyway" className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <span>{l.text}</span>
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Why start it anyway?
          <input value={reason} dir="auto" onChange={(e) => setReason(e.target.value)} placeholder="One line. It is kept with the card and in the activity log." className={cx(INPUT, 'bidi')} />
        </label>
      </form>
    </Dialog>
  );
}
