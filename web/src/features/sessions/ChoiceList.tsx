import { Check } from 'lucide-react';
import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../../shared/ui.tsx';

export interface Choice { value: string; label: ReactNode; detail?: ReactNode; tag?: ReactNode; disabled?: boolean }

// A radio group of rich rows: arrows move and choose, only the chosen row is a tab stop.
export function ChoiceList({ label, note, value, options, onChoose }: {
  label: string; note?: ReactNode; value: string; options: Choice[]; onChoose: (value: string, by: 'pointer' | 'key') => void;
}) {
  const head = useId();
  const enabled = options.filter((o) => !o.disabled);
  const stop = enabled.some((o) => o.value === value) ? value : enabled[0]?.value;
  const step = (e: KeyboardEvent<HTMLButtonElement>, at: string) => {
    const keys: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (!(e.key in keys) && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const i = enabled.findIndex((o) => o.value === at);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? enabled.length - 1 : (i + keys[e.key] + enabled.length) % enabled.length;
    const target = enabled[next];
    if (!target) return;
    onChoose(target.value, 'key');
    e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-choice="${CSS.escape(target.value)}"]`)?.focus();
  };
  return (
    <div role="radiogroup" aria-labelledby={head} className="py-1.5">
      <div id={head} className="px-3 pt-1.5 pb-1 text-caption font-semibold text-muted">{label}</div>
      {note && <div className="px-3 pb-1.5 text-meta text-muted">{note}</div>}
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} data-choice={o.value} disabled={o.disabled} tabIndex={o.value === stop ? 0 : -1}
            onClick={() => onChoose(o.value, 'pointer')} onKeyDown={(e) => step(e, o.value)}
            className={cx('mx-1.5 grid w-[calc(100%-0.75rem)] grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-2.5 rounded-box px-2 py-2 text-start transition-colors',
              'focus-visible:outline-offset-0 disabled:cursor-not-allowed disabled:opacity-60', on ? 'bg-live-soft' : 'hover:bg-raised')}>
            <span className="pt-0.5">{on && <Check aria-hidden className="size-4 text-live" strokeWidth={2.25} />}</span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-body font-medium text-ink">{o.label}{o.tag}</span>
              {o.detail && <span className="mt-0.5 block text-meta text-muted">{o.detail}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
