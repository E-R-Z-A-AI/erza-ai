import { CheckCircle2, GitCommitHorizontal, MessageSquare, Scale, type LucideIcon } from 'lucide-react';
import type { ReportTask, TaskRow } from '../../../../contracts/api.ts';
import { when } from '../../shared/format.ts';
import type { StateLook } from '../../shared/status.ts';
import { Bay, Bidi, StateCell, StateText, Strip, When } from '../../shared/ui.tsx';
import { staleClaimLook, taskLook } from '../tasks/index.ts';
import type { Guard, Happening } from './kitSummary.ts';

export function GuardRows({ title, rows }: { title: string; rows: Guard[] }) {
  return (
    <Bay title={title}>
      {rows.map((g) => (
        <Strip key={g.name} label={`${g.name}: ${g.look.label}`} state={<StateCell look={g.look} size="sm" />}>
          <div className="min-w-0 flex-1 px-3 py-1.5">
            <div className="text-item font-medium">{g.name}</div>
            <div className="text-note text-muted">{g.line}</div>
          </div>
        </Strip>
      ))}
    </Bay>
  );
}

// known: the kit's report has been read; before that, no task list is shown as empty.
export function HeldFiles({ tasks, rows, known }: { tasks: ReportTask[]; rows: Map<string, TaskRow>; known: boolean }) {
  if (!known) return <Bay title="Work that holds files"><p className="px-3 py-2.5 text-body text-muted">Not known until the kit's report is read.</p></Bay>;
  return (
    <Bay title="Work that holds files" count={tasks.length} empty="No task is open, so no edit is held to a task's files.">
      {tasks.map((t) => {
        const writes = rows.get(t.id)?.detail?.writes ?? [];
        const look: StateLook = t.claim?.stale ? staleClaimLook(t.claim) : taskLook(t.state);
        return (
          <Strip key={t.id} label={`${t.id}: ${look.label}`} state={<StateCell look={look} size="sm" />}>
            <div className="min-w-0 flex-1 space-y-0.5 px-3 py-1.5">
              <div className="text-item font-medium"><span className="font-mono text-note text-faint">{t.id}</span> <Bidi>{t.title}</Bidi></div>
              <div className="text-note text-muted">
                {writes.length ? <>May change only <span className="font-mono text-meta break-all"><Bidi>{writes.join(', ')}</Bidi></span></> : 'Names no files it may change.'}
              </div>
              <div className="text-meta text-faint">
                {t.claim ? (t.claim.stale ? `${t.claim.agent}'s hold ran out; another agent may take it over.` : `Held by ${t.claim.agent}${t.claim.expires ? ` until ${when(t.claim.expires)}` : ''}.`) : 'No agent holds it right now.'}
              </div>
            </div>
          </Strip>
        );
      })}
    </Bay>
  );
}

const KIND: Record<Happening['kind'], StateLook & { icon: LucideIcon }> = {
  Decision: { label: 'Decision', tone: 'neutral', icon: Scale },
  Handoff: { label: 'Handoff', tone: 'neutral', icon: MessageSquare },
  'Task done': { label: 'Task done', tone: 'ok', icon: CheckCircle2 },
  'Kit change': { label: 'Kit change', tone: 'neutral', icon: GitCommitHorizontal },
};

export function Lately({ items }: { items: Happening[] }) {
  return (
    <Bay title="What happened lately" count={items.length} empty="Nothing recorded yet: no decisions, handoffs, finished tasks or changes to the kit's files.">
      {items.map((h) => (
        <Strip key={h.key} state={<StateText look={KIND[h.kind]} />}>
          <Bidi className="min-w-0 flex-1 px-3 py-1.5 text-body break-words">{h.text}</Bidi>
          <When at={h.date} className="px-3 py-1.5 text-meta whitespace-nowrap text-faint tabular-nums" />
        </Strip>
      ))}
    </Bay>
  );
}
