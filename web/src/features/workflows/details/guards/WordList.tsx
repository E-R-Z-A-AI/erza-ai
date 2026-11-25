import { X } from 'lucide-react';
import { useState } from 'react';
import { INPUT } from '../../../../shared/ui.tsx';

// Words as chips: type one and press Enter (or a comma), click a chip's cross to take it out.
export function WordList({ label, words, onChange, readOnly, placeholder }: { label: string; words: string[]; onChange: (next: string[]) => void; readOnly: boolean; placeholder?: string }) {
  const [draft, setDraft] = useState('');
  const take = (text: string) => {
    const add = text.split(',').map((w) => w.trim()).filter((w) => w && !words.includes(w));
    if (add.length) onChange([...words, ...add]);
    setDraft('');
  };
  return (
    <div className="space-y-1.5">
      {words.length > 0 && (
        <ul aria-label={label} className="flex flex-wrap gap-1">
          {words.map((w) => (
            <li key={w} className="inline-flex items-center gap-1 rounded-full border border-rule-strong bg-sunk py-0.5 ps-2.5 pe-1 text-note">
              <span dir="auto">{w}</span>
              {!readOnly && <button type="button" aria-label={`Remove ${w}`} onClick={() => onChange(words.filter((x) => x !== w))} className="grid size-4 place-items-center rounded-full text-muted hover:bg-rule hover:text-ink"><X aria-hidden className="size-3" /></button>}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <input aria-label={`Add to ${label}`} className={INPUT} dir="auto" autoComplete="off" placeholder={placeholder ?? 'Type, then press Enter'} value={draft}
          onChange={(e) => setDraft(e.target.value)} onBlur={() => take(draft)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); take(draft); } }} />
      )}
    </div>
  );
}
