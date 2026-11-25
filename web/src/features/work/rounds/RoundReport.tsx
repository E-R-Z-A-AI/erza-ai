import { useState } from 'react';
import type { BoardCardRow } from '../../../../../contracts/board.ts';
import type { Iteration } from '../../../../../contracts/iterations.ts';
import type { IterationReview, RetroResponse } from '../../../../../contracts/rituals.ts';
import { Bidi, Button, Notice } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { usePersonas } from '../../personas/index.ts';
import { CardLink, RoundChip, type WorkLinks } from '../nav/index.ts';
import { retroPath, ritualsApi, reviewPath } from '../ritualsApi.ts';
import { resultLine } from './roundWords.ts';

const LIST = 'list-disc space-y-0.5 ps-5 text-note text-muted';

function Lines({ title, lines }: { title: string; lines: string[] }) {
  return lines.length ? <div className="space-y-1"><h3 className="text-note font-medium">{title}</h3><ul className={LIST}>{lines.map((l) => <li key={l}><Bidi>{l}</Bidi></li>)}</ul></div> : null;
}

export function RoundReport({ projectId, prefix, round, cards, links }: { projectId: string; prefix: string; round: Iteration; cards: BoardCardRow[]; links: WorkLinks }) {
  const review = useResource<IterationReview>(reviewPath(projectId, round.id)).data;
  const retro = useResource<RetroResponse>(retroPath(projectId, round.id)).data;
  const { personas } = usePersonas();
  const [persona, setPersona] = useState('');
  const [made, setMade] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const mine = round.cardIds.flatMap((id) => cards.find((c) => c.id === id) ?? []);
  const approved = mine.filter((c) => c.status === 'done');
  const left = mine.filter((c) => c.status !== 'done');
  const propose = async (line: string) => {
    setBusy(line); setError(null); setMade(false);
    try { await ritualsApi.propose(projectId, round.id, { line, target: { kind: 'persona-instructions', personaId: persona } }); setMade(true); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-6">
      <section aria-label="Report" className="space-y-3">
        <h2 className="text-body font-semibold">Report</h2>
        {review && <p role="status" className="text-body">{resultLine(review)}.</p>}
        {review && review.added + review.removed > 0 && <p className="text-note text-muted">{review.added} added and {review.removed} removed after the start.</p>}
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-1"><h3 className="text-note font-medium">Approved <span className="font-normal text-faint">{approved.length}</span></h3>
            {approved.length === 0 ? <p className="text-note text-muted">Nothing was approved.</p> : <ul className="space-y-1 text-body">{approved.map((c) => <li key={c.id}><CardLink projectId={projectId} prefix={prefix} card={c} /></li>)}</ul>}
          </div>
          <div className="space-y-1"><h3 className="text-note font-medium">{round.state === 'closed' ? 'Carried over' : 'Not done yet'} <span className="font-normal text-faint">{left.length}</span></h3>
            {left.length === 0 ? <p className="text-note text-muted">Nothing is left over.</p> : <ul className="space-y-1 text-body">{left.map((c) => <li key={c.id} className="flex flex-wrap items-baseline gap-x-2"><CardLink projectId={projectId} prefix={prefix} card={c} />{links.round(c) ? <RoundChip projectId={projectId} round={links.round(c)!} /> : <span className="text-note text-muted">back in the backlog</span>}</li>)}</ul>}
          </div>
        </div>
      </section>
      {retro && (
        <section aria-label="What to change next time" className="space-y-3">
          <h2 className="text-body font-semibold">What to change next time</h2>
          {retro.retro.items.length === 0 ? <p className="text-note text-muted">Nothing stood out.</p> : <ul className={LIST}>{retro.retro.items.map((i, n) => <li key={n}><Bidi>{i.text}</Bidi></li>)}</ul>}
          <Lines title="Keep" lines={retro.proposal.keep} />
          <Lines title="Stop" lines={retro.proposal.stop} />
          {retro.proposal.tryNext.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-note font-medium">Try next</h3>
              <label className="flex max-w-md flex-col gap-1 text-label font-medium text-faint">Add a line to this persona, as a proposal you approve in the Inbox
                <select className="h-9 rounded-full border border-field bg-bubble px-3 text-body text-ink" value={persona} onChange={(e) => setPersona(e.target.value)}>
                  <option value="">Choose a persona</option>
                  {(personas ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              {error && <Notice tone="bad" title="That was not proposed">{error}</Notice>}
              {made && <Notice tone="ok" title="Proposed">It waits in the Inbox. Nothing changes until you approve it.</Notice>}
              <ul className="space-y-2">
                {retro.proposal.tryNext.map((l) => (
                  <li key={l} className="flex flex-wrap items-center gap-2 text-note"><span className="min-w-0 flex-1"><Bidi>{l}</Bidi></span><Button busy={busy === l} disabled={!persona} onClick={() => void propose(l)}>Propose</Button></li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
