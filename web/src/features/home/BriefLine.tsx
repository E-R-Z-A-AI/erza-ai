import { Fragment, useId, useState } from 'react';
import { Bidi } from '../../shared/ui.tsx';
import type { Fact } from './brief.ts';
import './decision.css';

// A few quiet facts; one opens at a time into a sentence and the way to its screen.
export function BriefLine({ facts, onGo }: { facts: Fact[]; onGo: (view: string, projectId?: string | null) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const panel = useId();
  const fact = facts.find((f) => f.id === open);
  if (!facts.length) return null;
  return (
    <div role="group" aria-label="Brief" className="dq-brief">
      {facts.map((f, i) => (
        <Fragment key={f.id}>
          {i > 0 && <i aria-hidden />}
          <button type="button" aria-expanded={open === f.id} aria-controls={panel} onClick={() => setOpen(open === f.id ? null : f.id)}>{f.pill}</button>
        </Fragment>
      ))}
      {fact && (
        <div id={panel} className="dq-fact">
          <Bidi>{fact.text}</Bidi>
          <button type="button" onClick={() => onGo(fact.link.view)}>{fact.link.label} →</button>
        </div>
      )}
    </div>
  );
}
