import { SAMPLE_NOTICE } from '../../../../contracts/api.ts';
import { cx } from '../../shared/ui.tsx';

export function SampleBadge({ className, label = 'Sample' }: { className?: string; label?: string }) {
  return <span data-sample-badge title={SAMPLE_NOTICE} className={cx('inline-flex shrink-0 items-center rounded-full border border-rule-strong bg-sunk px-2 py-0.5 text-caption font-medium text-muted', className)}>{label}</span>;
}
