import type { LucideIcon } from 'lucide-react';
import { cx } from '../shared/ui.tsx';

interface Props {
  icon: LucideIcon;
  label: string;
  compact: boolean;
  here?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
  count?: { n: number; what: string };
  aria?: { label?: string; expanded?: boolean };
  tip: object;
  kbd?: string;
  mirror?: boolean;
}

// The same row in both widths: the label stays in place and fades, so the icon never moves.
export function RailItem({ icon: Icon, label, compact, here, disabled, title, onClick, count, aria, tip, kbd, mirror }: Props) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-current={here ? 'page' : undefined} aria-label={aria?.label} aria-expanded={aria?.expanded} title={title} {...tip}
      className={cx('relative flex w-full flex-none items-center gap-3 overflow-hidden rounded-box px-2.5 text-start text-item whitespace-nowrap transition-colors duration-(--dur-hover) disabled:opacity-40',
        compact ? 'h-[42px]' : 'h-9',
        here ? 'bg-rail-active text-rail-ink' : 'text-rail-muted hover:bg-rail-hover hover:text-rail-ink')}>
      <Icon aria-hidden strokeWidth={1.6} className={cx('size-[21px] shrink-0', mirror && 'rtl:-scale-x-100')} />
      <span className={cx('min-w-0 flex-1 truncate transition-opacity duration-(--dur-fact)', compact ? 'opacity-0' : 'opacity-100')}>{label}</span>
      {kbd && !compact && <kbd className="rounded-[5px] bg-rail-raised pointer-coarse:hidden px-1.5 py-1 text-label leading-none font-medium text-rail-muted">{kbd}</kbd>}
      {count && count.n > 0 && (
        <>
          <span aria-hidden className={cx('size-2 rounded-full bg-live', compact ? 'absolute end-2 top-2' : 'hidden')} />
          <span data-count={count.what} className={cx(compact ? 'sr-only' : 'text-meta text-faint')}>{count.n}<span className="sr-only"> {count.what}</span></span>
        </>
      )}
    </button>
  );
}
