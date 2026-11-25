import { Check, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { DoneGate, GateResponse, GateState } from '../../../../contracts/agile.ts';
import type { BoardCard } from '../../../../contracts/board.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { Bidi, Button, INPUT, Notice, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { RetryStronger } from '../routing/index.ts';
import { boardApi, cardPath } from './boardApi.ts';
import type { CardEdit } from './useCardEdit.ts';
import type { CardActions } from './useCardActions.ts';

const LABEL = 'flex flex-col gap-1 text-label font-medium text-faint';
const STATE_WORDS: Record<GateState, { title: string; tone: string }> = {
  ready: { title: 'Ready to approve', tone: 'text-ok' },
  'needs-attention': { title: 'Needs your attention', tone: 'text-warn' },
  blocked: { title: 'Cannot be approved yet', tone: 'text-bad' },
};

function Gate({ projectId, card, gate, actions, busy, run }: { projectId: string; card: BoardCard; gate: DoneGate; actions: CardActions; busy: boolean; run: () => void }) {
  const [reason, setReason] = useState('');
  const word = STATE_WORDS[gate.state];
  const approve = (anyway?: string) => void actions.act(card.id, () => boardApi.approve(projectId, card.id, anyway));
  return (
    <div className="space-y-2" data-gate={gate.state}>
      <p className={cx('text-body font-medium', word.tone)}>{word.title}</p>
      {gate.notice && <p className="text-note text-muted">No machine check: nothing was checked automatically, so this rests on your own review.</p>}
      {gate.checker && <p className="text-note text-muted">Check {gate.checker.result === 'met' ? 'passed' : gate.checker.result === 'unmet' ? 'failed' : 'could not decide'}: <Bidi>{gate.checker.reason}</Bidi></p>}
      {gate.reasons.length > 0 && <ul className="list-disc space-y-0.5 ps-5 text-note">{gate.reasons.map((r, i) => <li key={i} className={r.overridable ? 'text-ink' : 'text-bad'}><Bidi>{r.text}</Bidi></li>)}</ul>}
      {gate.state !== 'ready' && card.sessionIds.length > 0 && <RetryStronger sessionId={card.sessionIds[card.sessionIds.length - 1]!} signal={gate.state === 'blocked' ? 'gate-blocked' : 'review-rejected'} onStarted={(sid) => actions.view(sid)} />}
      <div className="flex flex-wrap gap-2">
        {card.doneWhen && <Button icon={ShieldCheck} busy={busy} onClick={run}>Run check</Button>}
        {gate.state === 'ready' && <Button tone="safe" icon={Check} busy={actions.busy === card.id} onClick={() => approve()}>Approve</Button>}
      </div>
      {gate.state === 'needs-attention' && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) approve(reason.trim()); }}>
          <label className={LABEL}>Why approve it anyway?
            <input value={reason} dir="auto" onChange={(e) => setReason(e.target.value)} placeholder="One line. It is kept with the card and in the activity log." className={cx(INPUT, 'bidi')} />
          </label>
          <Button type="submit" tone="safe" icon={Check} busy={actions.busy === card.id} disabled={!reason.trim()}>Approve anyway</Button>
        </form>
      )}
    </div>
  );
}

// What the card must show before it is done: its done-when line, whether it is code, and what the gate says now.
export function DonePanel({ projectId, card, edit, actions }: { projectId: string; card: BoardCard; edit: CardEdit; actions: CardActions }) {
  const inReview = card.status === 'in_review';
  const gate = useResource<GateResponse>(inReview ? `${cardPath(projectId, card.id)}/gate` : null);
  const [line, setLine] = useState(card.doneWhen ?? '');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLiveRefresh(['board-changed'], () => { if (inReview) void gate.reload(); });
  const run = async () => {
    setChecking(true); setError(null);
    try { gate.replace(await boardApi.check(projectId, card.id)); } catch (e) { setError((e as Error).message); } finally { setChecking(false); }
  };
  return (
    <section aria-label="Definition of done" className="space-y-3">
      <h3 className="text-heading font-semibold">Definition of done</h3>
      <label className={LABEL}>Done when (one line a checker can test against the final report)
        <input value={line} dir="auto" onChange={(e) => setLine(e.target.value)} placeholder="For example: totals round to cents and tests pass" className={cx(INPUT, 'bidi')}
          onBlur={() => { const next = line.trim() || null; if (next !== card.doneWhen) void edit.save({ doneWhen: next }); }} />
      </label>
      <label className="flex items-center gap-2 text-body">
        <input type="checkbox" checked={card.nonCode} onChange={(e) => void edit.save({ nonCode: e.target.checked })} />
        This card is not code (no changed files expected)
      </label>
      {inReview && (
        <>
          {error && <Notice tone="bad" title="The check did not run">{error}</Notice>}
          {gate.data ? <Gate projectId={projectId} card={card} gate={gate.data.gate} actions={actions} busy={checking} run={() => void run()} />
            : gate.error ? <Notice tone="bad" title="The gate could not be read" onRetry={() => void gate.reload()}>{gate.error}</Notice> : null}
        </>
      )}
    </section>
  );
}
