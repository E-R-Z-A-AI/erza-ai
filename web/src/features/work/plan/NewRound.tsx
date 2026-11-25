import { useState } from 'react';
import { Button, INPUT, Notice, cx } from '../../../shared/ui.tsx';
import { iterationsApi } from '../iterationsApi.ts';

const LABEL = 'flex min-w-0 flex-col gap-1 text-label font-medium text-faint';

export function NewRound({ projectId, on, made }: { projectId: string; on: boolean; made: () => Promise<unknown> }) {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    setBusy(true); setError(null);
    try {
      if (!on) await iterationsApi.turn(projectId, true);
      await iterationsApi.create(projectId, { name, goal });
      setName(''); setGoal(''); await made();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="max-w-xl space-y-3 surface rounded-panel p-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void create(); }}>
      <p className="text-body text-muted">A round is a week or so of work with a goal.</p>
      {error && <Notice tone="bad" title="The round was not planned">{error}</Notice>}
      <label className={LABEL}>Name<input value={name} dir="auto" onChange={(e) => setName(e.target.value)} placeholder="For example: Checkout polish" className={cx(INPUT, 'bidi')} /></label>
      <label className={LABEL}>Goal<input value={goal} dir="auto" onChange={(e) => setGoal(e.target.value)} placeholder="What should be true when it ends?" className={cx(INPUT, 'bidi')} /></label>
      <Button type="submit" tone="primary" busy={busy} disabled={!name.trim()}>Plan a round</Button>
    </form>
  );
}
