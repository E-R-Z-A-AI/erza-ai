import type { WorkflowSummary } from '../../../../contracts/workflows.ts';
import { cx } from '../../shared/ui.tsx';
import { TYPES, typeOf, typeText } from './types.ts';

const LOOK = { personal: 'bg-sunk text-muted', client: 'bg-live-soft text-live', system: 'bg-warn-soft text-warn' };

export function TypeBadge({ workflow, className }: { workflow: Pick<WorkflowSummary, 'scope' | 'clientName'>; className?: string }) {
  const type = typeOf(workflow);
  const Icon = TYPES.find((t) => t.value === type)!.icon;
  return (
    <span data-badge="scope" data-type={type} className={cx('inline-flex max-w-full items-center gap-1 rounded-box px-2 py-0.5 text-note font-medium', LOOK[type], className)}>
      <Icon aria-hidden className="size-3.5 shrink-0" /><span className="truncate">{typeText(workflow)}</span>
    </span>
  );
}
