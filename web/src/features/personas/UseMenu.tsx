import { CalendarClock, ChevronDown, KanbanSquare, MessageSquarePlus, Workflow } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { PersonaListItem, ProjectListItem } from '../../../../contracts/api.ts';
import { boardAsNext, chatAsNext, scheduleWorkflowNext } from '../../shared/draft.ts';
import { Bidi, Button, INPUT, Notice, Popover } from '../../shared/ui.tsx';
import { taskWorkflow } from './taskWorkflow.ts';

type Step = 'chat' | 'board' | 'workflow' | 'schedule' | null;
const ROW = 'flex w-full items-center gap-2.5 px-3 py-2 text-start text-body text-ink transition-colors hover:bg-bubble-hi';

export function UseMenu({ persona, project, projects, onGo }: { persona: PersonaListItem; project: ProjectListItem | null; projects: ProjectListItem[]; onGo: (view: string, projectId?: string | null) => void }) {
  const id = useId();
  const [step, setStep] = useState<Step>(null);
  const open = (persona.placement?.projects === undefined || persona.placement.projects === null) ? projects : projects.filter((p) => persona.placement!.projects!.includes(p.id));
  const [pick, setPick] = useState(project && !project.personal && open.some((p) => p.id === project.id) ? project.id : open[0]?.id ?? '');
  const [task, setTask] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = () => { setStep(null); setError(null); };

  const go = async (run: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await run(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const confirm: Record<Exclude<Step, null>, { label: string; run: () => Promise<void> }> = {
    chat: { label: 'Start the chat', run: async () => { chatAsNext(persona.id); onGo('sessions', pick); } },
    board: { label: 'Open the Board', run: async () => { boardAsNext(persona.id); onGo('work', pick); } },
    workflow: { label: 'Make the workflow', run: async () => { const wid = await taskWorkflow(persona, { projectId: pick || undefined }); window.location.hash = `/workflows//${wid}`; } },
    schedule: { label: 'Make it and schedule', run: async () => { const wid = await taskWorkflow(persona, { prompt: task, projectId: pick || undefined, publish: true }); scheduleWorkflowNext(wid); onGo('schedules', pick); } },
  };
  const needsProject = step !== null;
  const ready = step === 'schedule' ? task.trim() !== '' && pick !== '' : pick !== '' || step === 'workflow';

  const item = (icon: ReactNode, text: string, hint: string, onClick: () => void) => (
    <button type="button" className={ROW} onClick={onClick}>{icon}<span className="min-w-0"><span className="block">{text}</span><span className="block text-note text-muted">{hint}</span></span></button>
  );

  return (
    <>
      <Button popoverTarget={id} aria-haspopup="dialog" icon={ChevronDown} tone="primary" className="flex-row-reverse">Use it</Button>
      <Popover id={id} label={`Use ${persona.name}`} className="w-80" onClose={reset}>
        {(close) => needsProject ? (
          <div className="space-y-3 p-3">
            <button type="button" className="text-note text-live hover:underline" onClick={reset}>Back</button>
            {step === 'schedule' && (
              <label className="flex flex-col gap-1 text-label font-medium text-faint">What should it do each time?
                <textarea className="bidi min-h-20 w-full resize-y rounded-box border border-field bg-paper px-3 py-2 text-body text-ink focus:border-live" dir="auto" value={task} onChange={(e) => setTask(e.target.value)} placeholder="Review yesterday's changes" />
              </label>
            )}
            <label className="flex flex-col gap-1 text-label font-medium text-faint">{step === 'workflow' ? 'Runs in project' : 'Project'}
              <select className={INPUT} value={pick} onChange={(e) => setPick(e.target.value)}>
                {step === 'workflow' && <option value="">Any (asked when it runs)</option>}
                {open.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
            <Button tone="primary" busy={busy} disabled={!ready} onClick={() => void go(async () => { await confirm[step!].run(); close(); })}>{confirm[step!].label}</Button>
          </div>
        ) : (
          <ul className="py-1">
            <li className="px-3 pb-1 pt-2 text-note text-muted"><Bidi>{persona.name}</Bidi> can work in:</li>
            <li>{item(<MessageSquarePlus aria-hidden className="size-4 shrink-0 text-live" />, 'Start a chat', 'A new conversation as this persona', () => { if (project && !project.personal) { chatAsNext(persona.id); onGo('sessions'); close(); } else setStep('chat'); })}</li>
            <li>{item(<KanbanSquare aria-hidden className="size-4 shrink-0 text-live" />, 'Put it on a Board card', 'It works the card you start', () => setStep('board'))}</li>
            <li>{item(<Workflow aria-hidden className="size-4 shrink-0 text-live" />, 'Use it in a workflow', 'A new workflow with this persona as a step', () => setStep('workflow'))}</li>
            <li>{item(<CalendarClock aria-hidden className="size-4 shrink-0 text-live" />, 'Schedule it', 'Runs by itself at a time you set', () => setStep('schedule'))}</li>
          </ul>
        )}
      </Popover>
    </>
  );
}
