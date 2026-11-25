import { useId, useState, type KeyboardEvent } from 'react';
import { Bidi, cx } from '../../shared/ui.tsx';
import type { CardOption, CardView } from './cardOptions.ts';
import './decision.css';

const LETTERS = 'ABCDE';
const LATER = 'later';

interface Props {
  view: CardView; lead: boolean; onFocusCard: (id: string | null) => void;
  onChoose: (view: CardView, option: CardOption) => void; onLater: (view: CardView) => void; onAttend: (title: string | null) => void;
  onGo: (view: string, projectId?: string | null) => void;
}

// Keys A to E choose and L sets aside, only while the card itself has focus, so typing in the composer never reaches them.
export function DecisionCard({ view, lead, onFocusCard, onChoose, onLater, onAttend, onGo }: Props) {
  const id = useId();
  const [active, setActive] = useState<number | typeof LATER>(0);
  const letters = view.options.map((_, i) => LETTERS[i]).join(', ');
  const pick = (i: number | typeof LATER) => (i === LATER ? onLater(view) : onChoose(view, view.options[i]));
  const key = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (e.key === 'Enter') { e.preventDefault(); view.open(); return; }
    const i = k === 'l' ? LATER : LETTERS.toLowerCase().indexOf(k);
    if (i === LATER || (typeof i === 'number' && i >= 0 && i < view.options.length)) { e.preventDefault(); pick(i); }
  };
  const [primary, ...rest] = view.options;
  const shown = active === LATER ? null : view.options[active] ?? primary;
  const track = (e: { target: EventTarget }) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    setActive(b ? (b.dataset.i === LATER ? LATER : Number(b.dataset.i)) : 0);
  };

  return (
    <article tabIndex={0} aria-labelledby={`${id}-t`} aria-keyshortcuts={`${letters.replaceAll(', ', ' ')} L`}
      className={cx('dq', lead && 'lead')} onKeyDown={key}
      onMouseEnter={() => { onFocusCard(view.id); onAttend(view.title); }} onMouseLeave={() => { onFocusCard(null); onAttend(null); setActive(0); }}
      onFocus={(e) => { onFocusCard(view.id); onAttend(view.title); track(e); }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { onFocusCard(null); onAttend(null); } }}
      onMouseOver={track}>
      <span className="sr-only">{`Press ${letters} to choose, or L for later.`}</span>
      <div className="dq-head">
        <div className="dq-title">
          <span className="dq-tag"><Bidi>{view.tag}</Bidi></span>
          <h3 id={`${id}-t`}><Bidi>{view.title}</Bidi>{view.count > 1 && <span className="ms-2 font-normal text-faint">×{view.count}</span>}</h3>
          {rest.length > 0 && <span aria-hidden className="dq-hint">{rest.length === 1 ? '1 more choice' : `${rest.length} more choices`}</span>}
        </div>
        <button type="button" className={cx('dq-pri', primary.grants && 'grant')} data-i={0} onClick={() => pick(0)} aria-keyshortcuts="A">{primary.label}<kbd aria-hidden>A</kbd></button>
      </div>
      <div className="dq-more">
        {view.detail && <Bidi as="p" className="dq-detail">{view.detail}</Bidi>}
        {view.members && (
          <ul aria-label="Projects this covers" className="dq-members">
            {view.members.map((m) => <li key={m.projectId}><button type="button" title={m.detail} onClick={() => onGo('kit', m.projectId)}><Bidi>{m.projectName}</Bidi></button></li>)}
          </ul>
        )}
        <p className="dq-cons">{shown ? <><b>{shown.label}:</b> {shown.note}</> : <><b>Later:</b> Moves it to the end of this list. It stays in the Inbox.</>}</p>
        <div className="dq-opts">
          {rest.map((o, i) => <button key={o.label} type="button" className="dq-opt" data-i={i + 1} onClick={() => pick(i + 1)} aria-keyshortcuts={LETTERS[i + 1]}><kbd aria-hidden>{LETTERS[i + 1]}</kbd>{o.label}</button>)}
          <button type="button" className="dq-opt later" data-i={LATER} onClick={() => pick(LATER)} aria-keyshortcuts="L"><kbd aria-hidden>L</kbd>Later</button>
        </div>
      </div>
    </article>
  );
}
