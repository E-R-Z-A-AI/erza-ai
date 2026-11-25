import { useState } from 'react';
import type { Criterion } from '../../../../../contracts/board.ts';
import { Bidi, Button, INPUT, cx } from '../../../shared/ui.tsx';
import { agileApi, type EpicProposal } from '../agileApi.ts';
import { boardApi } from '../boardApi.ts';

export function FromSpec({ projectId, onMade, onError }: { projectId: string; onMade: () => Promise<unknown>; onError: (m: string | null) => void }) {
  const [path, setPath] = useState('');
  const [proposal, setProposal] = useState<EpicProposal | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>) => { setBusy(true); onError(null); try { await work(); } catch (e) { onError((e as Error).message); } finally { setBusy(false); } };
  const propose = () => run(async () => setProposal(await agileApi.proposal(projectId, path.trim())));
  const apply = (p: EpicProposal) => run(async () => {
    const { card } = await boardApi.create(projectId, p.epic);
    for (const c of p.cards) await boardApi.create(projectId, { title: c.title, parentId: card.id, criteria: c.criteria.map((text) => ({ text, state: 'open' })) as Criterion[] });
    setProposal(null); setPath(''); await onMade();
  });
  return (
    <div className="space-y-2">
      <form className="flex max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); if (path.trim()) void propose(); }}>
        <label className="min-w-0 flex-1"><span className="sr-only">Spec file in the project</span>
          <input value={path} onChange={(e) => { setPath(e.target.value); setProposal(null); }} placeholder="Spec file, for example specs/checkout.md" className={cx(INPUT, 'font-mono')} />
        </label>
        <Button type="submit" busy={busy && !proposal} disabled={!path.trim()}>Propose cards</Button>
      </form>
      {proposal && (
        <div className="space-y-2 rounded-panel border border-rule p-3">
          <p className="text-body font-medium">Nothing is created yet. This would add the epic <Bidi>{proposal.epic.title}</Bidi> with {proposal.cards.length} card{proposal.cards.length === 1 ? '' : 's'}:</p>
          <ul className="list-disc space-y-0.5 ps-5 text-note text-muted">{proposal.cards.map((c, i) => <li key={i}><Bidi>{c.title}</Bidi></li>)}</ul>
          <div className="flex gap-2"><Button tone="primary" busy={busy} onClick={() => void apply(proposal)}>Add them to the board</Button><Button tone="quiet" onClick={() => setProposal(null)}>Discard</Button></div>
        </div>
      )}
    </div>
  );
}
