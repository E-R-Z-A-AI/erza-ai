import { Check, ClipboardList, Pencil } from 'lucide-react';
import type { SessionEvent } from '../../../../contracts/api.ts';
import { Markdown } from '../../shared/Markdown.tsx';
import { Button } from '../../shared/ui.tsx';

type Approval = Extract<SessionEvent, { kind: 'approval' }>;

export function PlanText({ event: e, open }: { event: Approval; open?: boolean }) {
  if (!e.plan) return null;
  return (
    <details open={open} className="w-full text-note">
      <summary className="cursor-pointer text-meta font-medium text-muted">The plan{e.planFile ? ' (kept by ERZA, outside your project)' : ''}</summary>
      <div aria-label="The plan" className="mt-1 max-h-96 overflow-auto rounded-box bg-paper/60 px-3 py-2"><Markdown text={e.plan} /></div>
    </details>
  );
}

export function PlanReview({ event: e, busy, onApprove, onKeep }: { event: Approval; busy: boolean; onApprove: () => void; onKeep: () => void }) {
  return (
    <div role="group" aria-label="The agent has a plan" className="space-y-2.5 rounded-panel bg-bubble ring-1 ring-warn/40 ring-inset px-3.5 py-3">
      <div className="flex items-center gap-2 text-body font-semibold"><ClipboardList aria-hidden className="size-4 shrink-0 text-warn" />The agent has a plan and wants to start</div>
      <PlanText event={e} open />
      <div className="text-meta text-muted">Approve it to let the agent leave plan mode, or keep planning and tell it what to change. The plan stays with the project either way.</div>
      <div className="flex flex-wrap gap-2">
        <Button tone="safe" icon={Check} busy={busy} onClick={onApprove}>Approve plan</Button>
        <Button icon={Pencil} disabled={busy} onClick={onKeep}>Keep planning</Button>
      </div>
    </div>
  );
}
