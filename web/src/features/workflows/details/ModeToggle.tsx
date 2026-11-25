import { cx } from '../../../shared/ui.tsx';

export function ModeToggle({ label, on, onChange, disabled, words }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; words: [string, string] }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-box border border-rule-strong bg-sunk p-0.5">
      {([[false, words[0]], [true, words[1]]] as const).map(([value, text]) => (
        <button key={text} type="button" aria-pressed={on === value} disabled={disabled} onClick={() => on !== value && onChange(value)}
          className={cx('h-6 rounded-cell px-2.5 text-note font-medium transition-colors', on === value ? 'bg-paper text-ink shadow-card' : 'text-muted hover:text-ink')}>{text}</button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ label, value, onChange, options, disabled }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; hint?: string }[]; disabled?: boolean }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full rounded-box border border-rule-strong bg-sunk p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} title={o.hint} disabled={disabled} onClick={() => value !== o.value && onChange(o.value)}
          className={cx('h-7 min-w-0 truncate rounded-cell px-3 text-note font-medium transition-colors', value === o.value ? 'bg-paper text-ink shadow-card' : 'text-muted hover:text-ink')}>{o.label}</button>
      ))}
    </div>
  );
}
