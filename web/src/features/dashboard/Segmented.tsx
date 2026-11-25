import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../../shared/ui.tsx';

export interface Choice<T extends string> { value: T; label: ReactNode; title?: string }

// A radio group drawn as one control: arrows move the choice, as native radios do.
export function Segmented<T extends string>({ label, value, onChange, choices, className }: { label: string; value: T; onChange: (v: T) => void; choices: Choice<T>[]; className?: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const dir = getComputedStyle(e.currentTarget).direction === 'rtl' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') ? -step : step;
    const next = (i + dir + choices.length) % choices.length;
    onChange(choices[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex min-w-0 rounded-full border border-field bg-sunk p-0.5', className)}>
      {choices.map((c, i) => {
        const on = c.value === value;
        return (
          <button key={c.value} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} title={c.title}
            onClick={() => onChange(c.value)} onKeyDown={(e) => onKey(e, i)}
            className={cx('inline-flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-body font-medium whitespace-nowrap transition-colors', on ? 'bg-bubble-hi text-ink' : 'text-muted hover:text-ink')}>
            {c.label}
          </button>
        );
      })}
    </div>
  );
}
