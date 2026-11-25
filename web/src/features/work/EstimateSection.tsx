import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { BoardCard } from '../../../../contracts/board.ts';
import type { EstimateProposal } from '../../../../contracts/estimate.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { Button, INPUT, Notice, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { EstimateTable } from './EstimateTable.tsx';
import { dollars } from './estimateWords.ts';
import { estimateApi, estimatePath, type EstimateResponse } from './estimateApi.ts';

const LABEL = 'flex min-w-0 flex-col gap-1 text-label font-medium text-faint';

function Form({ projectId, card, current, proposal, saved }: { projectId: string; card: BoardCard; current: EstimateResponse['estimate']; proposal: EstimateProposal | null; saved: () => void }) {
  const seed = proposal ?? current;
  const [usd, setUsd] = useState(seed ? String(seed.usd) : '');
  const [minutes, setMinutes] = useState(seed?.minutes != null ? String(seed.minutes) : '');
  const [rounds, setRounds] = useState(seed ? String(seed.reviewRounds) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = usd.trim() !== '' && Number.isFinite(Number(usd));
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await estimateApi.set(projectId, card.id, { usd: Number(usd), ...(minutes ? { minutes: Number(minutes) } : {}), ...(rounds ? { reviewRounds: Number(rounds) } : {}), ...(proposal ? { from: proposal.basis, fromBy: proposal.by === 'model' ? 'model' as const : 'history' as const } : {}) });
      saved();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (valid) void save(); }}>
      {error && <Notice tone="bad" title="The estimate was not saved">{error}</Notice>}
      <div className="grid grid-cols-3 gap-2">
        <label className={LABEL}>Dollars<input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} className={INPUT} /></label>
        <label className={LABEL}>Minutes<input inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} className={INPUT} /></label>
        <label className={LABEL}>Reviews<input inputMode="numeric" value={rounds} onChange={(e) => setRounds(e.target.value)} className={INPUT} /></label>
      </div>
      <Button type="submit" busy={busy} disabled={!valid}>{current ? 'Update estimate' : 'Save estimate'}</Button>
    </form>
  );
}

// An estimate is a number you can edit; ERZA only proposes one, from similar finished cards first.
export function EstimateSection({ projectId, card }: { projectId: string; card: BoardCard }) {
  const data = useResource<EstimateResponse>(estimatePath(projectId, card.id));
  const [proposal, setProposal] = useState<EstimateProposal | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [formKey, setFormKey] = useState(0);
  useLiveRefresh(['board-changed'], () => { void data.reload(); });
  const ask = async () => {
    setAsking(true); setReason(null);
    try { const r = await estimateApi.propose(projectId, card.id); setProposal(r.proposal); setReason(r.reason); setFormKey((k) => k + 1); } catch (e) { setReason((e as Error).message); } finally { setAsking(false); }
  };
  const d = data.data;
  return (
    <section aria-label="Estimate and actual" className="space-y-2">
      <h3 className="text-body font-medium">Estimate and actual</h3>
      {data.error && !d && <Notice tone="bad" title="The estimate could not be read" onRetry={() => void data.reload()}>{data.error}</Notice>}
      {d && <EstimateTable estimate={d.estimate} actual={d.actual} />}
      {d?.estimate && <p className="text-note text-muted">{d.estimate.basis}</p>}
      {d && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button icon={Sparkles} busy={asking} onClick={() => void ask()}>Suggest an estimate</Button>
            {proposal && <span className={cx('text-note', proposal.by === 'model' ? 'text-warn' : 'text-muted')}>{dollars(proposal.usd)}, {proposal.confidence} confidence. {proposal.basis}</span>}
          </div>
          {reason && <p className="text-note text-muted">{reason}</p>}
          <Form key={`${d.estimate?.at ?? 'none'}-${formKey}`} projectId={projectId} card={card} current={d.estimate} proposal={proposal} saved={() => { setProposal(null); void data.reload(); }} />
        </>
      )}
    </section>
  );
}
