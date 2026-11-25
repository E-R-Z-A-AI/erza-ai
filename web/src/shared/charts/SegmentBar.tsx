import { cx } from '../ui.tsx';

const HATCH = 'repeating-linear-gradient(135deg, var(--chart-warn) 0 2px, color-mix(in srgb, var(--chart-warn) 35%, transparent) 2px 4px)';

export interface Part { key: string; value: number; tone: 'ok' | 'warn' | 'context' | 'edge' }

const LOOK: Record<Part['tone'], { className: string; style?: { backgroundImage: string } }> = {
  ok: { className: 'bg-chart-ok' },
  warn: { className: '', style: { backgroundImage: HATCH } },
  context: { className: 'bg-chart-context' },
  edge: { className: 'border border-chart-context' },
};

export function SegmentBar({ parts, label, className }: { parts: Part[]; label: string; className?: string }) {
  return (
    <div role="img" aria-label={label} className={cx('flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-bubble-hi', className)}>
      {parts.map((p) => p.value > 0 && <span key={p.key} className={cx('h-full', LOOK[p.tone].className)} style={{ flexGrow: p.value, flexBasis: 0, ...LOOK[p.tone].style }} />)}
    </div>
  );
}
