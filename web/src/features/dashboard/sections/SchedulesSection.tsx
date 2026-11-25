import { ArrowRight, CalendarClock, Loader2, PauseCircle } from 'lucide-react';
import { exactly } from '../../../shared/format.ts';
import { Bidi, Button, EmptyState, ProjectMark, When } from '../../../shared/ui.tsx';
import { percent, whole } from '../../../shared/charts/format.ts';
import { RunStrip } from '../../../shared/charts/RunStrip.tsx';
import { RUN } from '../look.ts';
import { Section, Sheet } from '../Section.tsx';
import type { SectionProps } from './props.ts';


export function SchedulesSection({ a, onGo }: SectionProps) {
  const list = a.schedules;
  return (
    <Section id="dash-schedules" title="Scheduled runs" lead="Each schedule's latest runs, oldest first, and when it runs next."
      actions={list.length > 0 && <Button tone="quiet" icon={ArrowRight} onClick={() => onGo('schedules', a.projectId ?? undefined)}>Open schedules</Button>}>
      {list.length === 0
        ? <EmptyState icon={CalendarClock} title="No schedule yet" action={<Button icon={ArrowRight} onClick={() => onGo('schedules', a.projectId ?? undefined)}>Create a schedule</Button>}>A schedule runs a prompt on its own, such as a morning brief.</EmptyState>
        : (
          <Sheet className="p-0 sm:p-0">
            <ul className="divide-y divide-rule">
              {list.map((s) => {
                const passed = s.runs.filter((r) => r.outcome === 'passed').length;
                return (
                  <li key={s.id} className="grid grid-cols-1 gap-x-6 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(12rem,1fr)_auto_13rem] lg:items-center">
                    <div className="min-w-0">
                      <Bidi className="block truncate text-body font-semibold text-ink">{s.title}</Bidi>
                      {!a.projectId && <ProjectMark id={s.projectId} name={<Bidi className="text-meta text-muted">{s.projectName}</Bidi>} />}
                    </div>
                    <div className="flex min-w-0 items-center gap-3">
                      {s.runs.length
                        ? <RunStrip label={`Latest runs of ${s.title}`} runs={s.runs.map((r) => ({ key: r.at, label: RUN[r.outcome].label, swatch: RUN[r.outcome].swatch, title: exactly(r.at) ?? r.at }))} />
                        : <span className="text-meta text-faint">No run yet</span>}
                      {s.runs.length > 0 && <span className="text-meta whitespace-nowrap text-muted">{percent(passed, s.runs.length)} passed <span className="text-faint">of {whole(s.runs.length)}</span></span>}
                    </div>
                    <div className="text-meta sm:col-span-2 lg:col-span-1 lg:text-end">
                      {s.running ? <span className="inline-flex items-center gap-1.5 text-live"><Loader2 aria-hidden className="size-3.5 animate-spin" />Running now</span>
                        : s.off ? <span className="inline-flex items-start gap-1.5 text-warn"><PauseCircle aria-hidden className="mt-0.5 size-3.5 shrink-0" /><span className="line-clamp-2 text-start">{s.off}</span></span>
                        : s.nextDue ? (Date.parse(s.nextDue) <= Date.now() ? <span className="text-ink">Due now, waiting for a free slot</span> : <span className="text-muted">Next <When at={s.nextDue} className="text-ink" /></span>)
                        : <span className="text-faint">Not due</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Sheet>
        )}
    </Section>
  );
}
