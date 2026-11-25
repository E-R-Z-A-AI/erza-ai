import { useState } from 'react';
import { Details } from '../../shared/ui.tsx';

const KEY = 'acc-harness-intro';
const STEPS = [
  ['Ask', 'Use the button on a tab, or ask in any chat: "write a spec for…", "record this decision".'],
  ['The agent writes it', "It fills the kit's templates in the project; the project instructions also tell it to record what it decides and learns while it works."],
  ['You check it here', 'Specs, tasks and their proof appear below. Tasks show whether their checks passed; nothing here is edited by ERZA.'],
];

// Open on the first visit, then closed unless the person opened it again; the last choice is kept in this browser.
// Decided once per page load, so the screen mounting twice during one visit does not count as a second visit.
let opening: boolean | null = null;
function readOpen(): boolean {
  if (opening !== null) return opening;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === null) localStorage.setItem(KEY, 'closed');
    opening = saved !== 'closed';
  } catch { opening = true; }
  return opening;
}

export function HarnessIntro() {
  const [open, setOpen] = useState(readOpen);
  const toggle = (next: boolean) => { if (next === open) return; opening = next; setOpen(next); try { localStorage.setItem(KEY, next ? 'open' : 'closed'); } catch { /* the choice lasts this visit */ } };
  return (
    <Details label="How the harness works" open={open} onToggle={toggle} className="border-t-0 pt-0">
      <ol aria-label="How the harness works" className="grid gap-3 md:grid-cols-3">
        {STEPS.map(([title, line], i) => (
          <li key={title} className="flex gap-3 rounded-panel border border-rule px-4 py-3">
            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-sunk text-meta font-semibold text-muted ring-1 ring-rule">{i + 1}</span>
            <span className="min-w-0"><span className="block text-item font-semibold text-ink">{title}</span><span className="block text-note text-muted">{line}</span></span>
          </li>
        ))}
      </ol>
    </Details>
  );
}
