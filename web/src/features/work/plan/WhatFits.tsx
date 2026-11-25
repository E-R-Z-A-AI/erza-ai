import { useState } from 'react';
import type { IterationPlan } from '../../../../../contracts/iterations.ts';
import { Meter } from '../../../shared/charts/index.ts';
import { Button, INPUT, Notice } from '../../../shared/ui.tsx';
import { dollars, plural } from '../estimateWords.ts';
import { iterationsApi } from '../iterationsApi.ts';

import { suggestionLine } from './planWords.ts';

const LABEL = 'flex min-w-0 flex-col gap-1 text-label font-medium text-faint';

export function WhatFits({ projectId, plan, changed }: { projectId: string; plan: IterationPlan; changed: () => Promise<unknown> }) {
  const { iteration: it, load, suggested } = plan;
  const [editing, setEditing] = useState(false);
  const [reviews, setReviews] = useState(it.capacity.reviews > 0 ? String(it.capacity.reviews) : '');
  const [usd, setUsd] = useState(it.capacity.usd === null ? '' : String(it.capacity.usd));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = (reviews === '' || /^\d+$/.test(reviews)) && (usd === '' || (Number.isFinite(Number(usd)) && Number(usd) >= 0));
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await iterationsApi.patch(projectId, it.id, { version: it.version, capacity: { reviews: reviews === '' ? 0 : Number(reviews), usd: usd === '' ? null : Number(usd) } });
      setEditing(false); await changed();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const idea = suggestionLine(suggested);
  const cap = it.capacity;
  return (
    <aside aria-label="What fits" className="space-y-3 surface rounded-panel p-4">
      <h2 className="text-body font-semibold">What fits</h2>
      <Meter label="Planned against your limits" rows={[
        { label: 'Reviews', value: load.estimatedReviews, limit: cap.reviews > 0 ? cap.reviews : null, figure: `about ${load.estimatedReviews} of ${cap.reviews}`, none: `about ${load.estimatedReviews}, no limit set`, over: cap.reviews > 0 && load.estimatedReviews > cap.reviews ? 'Over the limit' : null },
        { label: 'Money', value: load.estimatedUsd ?? 0, limit: cap.usd, figure: `about ${dollars(load.estimatedUsd ?? 0)} of ${cap.usd === null ? '' : dollars(cap.usd)}`, none: load.estimatedUsd === null ? 'No money limit' : `about ${dollars(load.estimatedUsd)}, no limit set`, over: cap.usd !== null && (load.estimatedUsd ?? 0) > cap.usd ? 'Over the limit' : null },
      ]} />
      {idea && (
        <p className="text-note text-muted">From your recent rounds, ERZA suggests {idea}. {suggested.basis}
          {!editing && <> <button type="button" className="text-ink underline" onClick={() => { setReviews(String(suggested.reviews)); setUsd(suggested.usd === null ? '' : String(suggested.usd)); setEditing(true); }}>Use it</button></>}
        </p>
      )}
      {editing ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (valid) void save(); }}>
          {error && <Notice tone="bad" title="The limits were not saved">{error}</Notice>}
          <label className={LABEL}>Reviews you can give<input inputMode="numeric" value={reviews} onChange={(e) => setReviews(e.target.value)} className={INPUT} /></label>
          <label className={LABEL}>Money limit<input inputMode="decimal" value={usd} placeholder="none" onChange={(e) => setUsd(e.target.value)} className={INPUT} /></label>
          <div className="flex gap-2"><Button type="submit" busy={busy} disabled={!valid}>Save limits</Button><Button tone="quiet" onClick={() => setEditing(false)}>Cancel</Button></div>
        </form>
      ) : (
        <>
          <p className="text-note text-muted">{cap.reviews > 0 ? `You can review ${plural(cap.reviews, 'card')} at a time.` : 'No review limit set.'}{cap.usd === null ? ' No money limit.' : ` Money limit ${dollars(cap.usd)}.`}</p>
          <Button onClick={() => setEditing(true)}>Change limits</Button>
        </>
      )}
    </aside>
  );
}
