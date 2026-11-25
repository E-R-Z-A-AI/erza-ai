import { Check, ChevronDown, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './ui.tsx';

import type { ComboOption } from './comboOption.ts';

export type { ComboOption };

// A list too long to scan: type to narrow it, arrows to move, Enter to choose, Escape to leave unchanged.
export function Combobox({ label, value, options, onChange, className, buttonClassName, placeholder = 'Type to find…' }: {
  label: string; value: string; options: ComboOption[]; onChange: (value: string) => void; className?: string; buttonClassName?: string; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const current = options.find((o) => o.value === value || o.also?.includes(value));
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = options.filter((o) => (words.length ? words.every((w) => `${o.label} ${o.parent ?? ''}`.toLocaleLowerCase().includes(w)) : !o.older || o === current));
  const folded = !words.length && options.some((o) => o.older && o !== current);
  const sections = shown.reduce<{ name: string | undefined; rows: { o: ComboOption; i: number }[] }[]>((acc, o, i) => {
    const last = acc[acc.length - 1];
    if (last && last.name === o.group) last.rows.push({ o, i }); else acc.push({ name: o.group, rows: [{ o, i }] });
    return acc;
  }, []);
  const at = shown.length ? Math.min(active, shown.length - 1) : -1;

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const close = () => { setOpen(false); setQuery(''); button.current?.focus(); };
  const choose = (o: ComboOption | undefined) => { if (!o || o.disabled) return; close(); if (o.value !== value) onChange(o.value); };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(shown.length ? (at + 1) % shown.length : 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(shown.length ? (at - 1 + shown.length) % shown.length : 0); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(shown[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  };

  return (
    <div ref={box} className={cx('relative', className)}>
      <button ref={button} type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} title={current?.title ?? current?.label}
        onClick={() => { setOpen((o) => !o); setActive(Math.max(0, options.filter((o) => !o.older || o === current).findIndex((o) => o === current))); }}
        className={cx('flex h-9 w-full items-center gap-2 rounded-box border px-2.5 text-start text-body font-medium', buttonClassName)}>
        {current?.mark}<span className="min-w-0 flex-1 truncate">{current?.label ?? '—'}{current?.parent && <>{' '}<span className="ms-1.5 text-note font-normal opacity-70">{current.parent}</span></>}</span><ChevronDown aria-hidden className="size-4 shrink-0 opacity-70" />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-panel border border-rule bg-paper text-ink shadow-pop">
          <div className="flex items-center gap-2 border-b border-rule px-2.5">
            <Search aria-hidden className="size-4 shrink-0 text-faint" />
            <input autoFocus role="combobox" aria-expanded aria-controls={`${id}-list`} aria-label={`Find a ${label.toLowerCase()}`} aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
              value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={keys} placeholder={placeholder} dir="auto"
              className="bidi h-9 w-full bg-transparent text-body outline-none placeholder:text-faint" />
          </div>
          <ul id={`${id}-list`} role="listbox" aria-label={label} className="max-h-72 overflow-y-auto p-1">
            {sections.map((sec) => {
              const rows = sec.rows.map(({ o, i }) => (
                <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o === current} aria-disabled={o.disabled || undefined} onMouseMove={() => setActive(i)} onClick={() => choose(o)}
                  ref={(el) => { if (el && i === at) el.scrollIntoView({ block: 'nearest' }); }}
                  className={cx('flex items-center gap-2 rounded-box px-2.5 py-1.5 text-body', o.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer', i === at && 'bg-raised')}>
                  {o.mark}<span className="min-w-0 flex-1"><span className="block truncate" title={o.title}>{sec.name && o.row ? o.row : o.label}{o.parent && <>{' '}<span className="ms-1.5 text-note text-muted">{o.parent}</span></>}</span>{o.detail && <span className="block text-meta text-muted">{o.detail}</span>}</span>{o === current && <Check aria-hidden className="size-4 shrink-0 text-live" />}
                </li>
              ));
              if (!sec.name) return rows;
              return (
                <li key={sec.name} role="presentation">
                  <div aria-hidden className="px-2.5 pt-2 pb-0.5 text-caption font-semibold text-muted">{sec.name}</div>
                  <ul role="group" aria-label={sec.name}>{rows}</ul>
                </li>
              );
            })}
            {folded && <li role="presentation" className="px-2.5 py-1.5 text-meta text-muted">Older models show when you search for them.</li>}
            {!shown.length && <li className="px-2.5 py-1.5 text-note text-muted">Nothing matches “{query}”.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
