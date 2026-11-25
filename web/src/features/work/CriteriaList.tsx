import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { BoardCard, Criterion } from '../../../../contracts/board.ts';
import { Bidi, Button, INPUT, cx } from '../../shared/ui.tsx';
import { boardApi } from './boardApi.ts';
import type { CardEdit } from './useCardEdit.ts';

interface Draft { id?: string; text: string; state: Criterion['state'] }
const STATES: { value: Criterion['state']; label: string }[] = [{ value: 'open', label: 'Open' }, { value: 'met', label: 'Met' }, { value: 'unmet', label: 'Not met' }];

// What done means for the card, in the person's words; only the person marks one met or not met.
function Waive({ projectId, card, criterion, changed }: { projectId: string; card: BoardCard; criterion: Criterion; changed: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    try { await boardApi.waive(projectId, card.id, criterion.id, reason.trim()); setOpen(false); setReason(''); await changed(); } catch (e) { setError((e as Error).message); }
  };
  if (!open) return <Button tone="quiet" onClick={() => setOpen(true)} aria-label={`Set aside: ${criterion.text}`}>Set aside</Button>;
  return (
    <form className="flex w-full flex-col gap-1.5" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) void submit(); }}>
      <label className="text-label font-medium text-faint">Why set this aside?<input value={reason} dir="auto" onChange={(e) => setReason(e.target.value)} className={cx(INPUT, 'bidi')} /></label>
      <div className="flex gap-2"><Button type="submit" disabled={!reason.trim()}>Set aside</Button><Button tone="quiet" onClick={() => setOpen(false)}>Cancel</Button></div>
      {error && <p role="alert" className="text-note text-bad">{error}</p>}
    </form>
  );
}

export function CriteriaList({ card, edit, projectId, changed }: { card: BoardCard; edit: CardEdit; projectId: string; changed: () => Promise<unknown> }) {
  const [text, setText] = useState('');
  // The server decides who set a state and gives a new criterion its id.
  const send = (criteria: Draft[]) => edit.save({ criteria: criteria.map(({ id, text: t, state }) => ({ ...(id ? { id } : {}), text: t, state })) as Criterion[] });
  const add = async () => { const t = text.trim(); if (!t) return; setText(''); await send([...card.criteria, { text: t, state: 'open' }]); };
  const met = card.criteria.filter((c) => c.state === 'met').length;

  return (
    <section aria-label="Acceptance criteria" className="space-y-2">
      <h3 className="text-heading font-semibold">Acceptance criteria{card.criteria.length > 0 && <span className="ms-2 text-body font-normal text-faint">{met}/{card.criteria.length}</span>}</h3>
      <ul className="space-y-1.5">
        {card.criteria.map((c) => (
          <li key={c.id} className="@container flex flex-col gap-1.5 @sm:flex-row @sm:flex-wrap @sm:items-start @sm:gap-2">
            <select aria-label={`State of ${c.text}`} value={c.state} onChange={(e) => void send(card.criteria.map((x) => (x.id === c.id ? { ...x, state: e.target.value as Criterion['state'] } : x)))}
              className="h-8 shrink-0 rounded-[10px] border border-field bg-bubble px-1.5 text-note text-ink">
              {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <Bidi className={cx('order-first min-w-0 text-body [overflow-wrap:anywhere] @sm:order-none @sm:flex-1 @sm:pt-1', c.state === 'met' ? 'text-muted line-through' : 'text-ink')}>{c.text}</Bidi>
            <Button tone="quiet" icon={X} aria-label={`Remove criterion: ${c.text}`} onClick={() => void send(card.criteria.filter((x) => x.id !== c.id))} />
            {c.waived && <p className="w-full ps-1 text-note text-muted">Set aside: <Bidi>{c.waived.reason}</Bidi></p>}
            {card.status === 'in_review' && c.state !== 'met' && !c.waived && <Waive projectId={projectId} card={card} criterion={c} changed={changed} />}
          </li>
        ))}
      </ul>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <label className="min-w-0 flex-1"><span className="sr-only">New criterion</span>
          <input value={text} dir="auto" onChange={(e) => setText(e.target.value)} placeholder="What must be true when this is done?" className={cx(INPUT, 'bidi')} />
        </label>
        <Button type="submit" icon={Plus} disabled={!text.trim()} busy={edit.busy}>Add</Button>
      </form>
    </section>
  );
}
