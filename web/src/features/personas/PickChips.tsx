import { X } from 'lucide-react';
import { useState } from 'react';
import type { Picked } from '../../../../contracts/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, cx, INPUT } from '../../shared/ui.tsx';
import { wordsOf } from './personaDraft.ts';

export function PickChips<T extends string>({ label, ids, value, onChange }: { label: string; ids: readonly T[]; value: Picked<T>; onChange: (v: Picked<T>) => void }) {
  const [phrase, setPhrase] = useState('');
  const full = value.picks.length + value.other.length >= settings.personaListItems;
  const flip = (id: T) => onChange({ ...value, picks: value.picks.includes(id) ? value.picks.filter((x) => x !== id) : [...value.picks, id] });
  const add = () => {
    const t = phrase.trim();
    if (t && !full && !value.other.includes(t)) onChange({ ...value, other: [...value.other, t] });
    setPhrase('');
  };
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-label font-medium text-faint">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {ids.map((id) => {
          const on = value.picks.includes(id);
          return <button key={id} type="button" aria-pressed={on} onClick={() => flip(id)} disabled={!on && full}
            className={cx('rounded-full border px-3 py-1 text-note transition-colors disabled:opacity-40', on ? 'border-live bg-bubble-hi text-ink' : 'border-field bg-paper text-muted hover:text-ink')}>{wordsOf(id)}</button>;
        })}
        {value.other.map((o) => (
          <span key={o} className="inline-flex items-center gap-1 rounded-full border border-live bg-bubble-hi py-1 ps-3 pe-1.5 text-note text-ink">
            <Bidi>{o}</Bidi>
            <button type="button" aria-label={`Remove ${o}`} onClick={() => onChange({ ...value, other: value.other.filter((x) => x !== o) })} className="grid size-5 place-items-center rounded-full text-muted hover:text-ink"><X aria-hidden className="size-3" /></button>
          </span>
        ))}
      </div>
      <input className={`bidi ${INPUT} max-w-xs`} dir="auto" aria-label={`Add to ${label.toLowerCase()}`} value={phrase} maxLength={settings.personaItemChars} disabled={full}
        onChange={(e) => setPhrase(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} onBlur={add} placeholder="Something else, then Enter" />
    </fieldset>
  );
}
