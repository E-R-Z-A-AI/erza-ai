import { CalendarClock, Pause, Pencil, Play, Plus, Trash2, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HealthResponse, ProjectListItem, SchedulesResponse, ScheduleView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { openSessionNext, takeFocus, takeScheduleWorkflow } from '../../shared/draft.ts';
import { exactly } from '../../shared/format.ts';
import { projectName } from '../../shared/personalSpace.ts';
import { settings } from '../../shared/settings.ts';
import { toast } from '../../shared/toast.tsx';
import { lookOf } from '../../shared/status.ts';
import { Bay, Bidi, Button, DetailHead, DetailPanel, Details, Facts, Field, NextStep, Notice, PageHeader, Pending, ProjectMark, StateCell, StateText, Strip, When, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { RITUALS, type Ritual } from './rituals.ts';
import { cadenceText, NEEDS_TRUST, nextRunText, OUTCOME, scheduleLook, span, triggerText, zoneNote } from './look.ts';
import { RunHistory } from './RunHistory.tsx';
import { ScheduleForm } from './ScheduleForm.tsx';
import { whileVisible } from '../../shared/visible.ts';

type Editing = { id: string | null; ritual?: Ritual; workflow?: string } | null;

// Prompts that run on their own as ordinary sessions, or the kit's drift check and the weekly report; each leaves a result to read.
export function SchedulesView({ project, projects, health, onGo }: {
  project: ProjectListItem | null; projects: ProjectListItem[] | null; health: HealthResponse | null; onGo: (view: string, projectId?: string | null) => void;
}) {
  const { data, error: loadError, reload, replace } = useResource<SchedulesResponse>('/api/schedules');
  const [editing, setEditing] = useState<Editing>(() => { const workflow = takeScheduleWorkflow(); return workflow ? { id: null, workflow } : null; });
  const [selected, setSelected] = useState<string | null>(() => takeFocus('schedules'));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Deleted schedules wait out the Undo before the bridge is told.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    return whileVisible(() => { void reload(); }, settings.schedulePollMs);
  }, [reload]);

  if (!data) return <div className="space-y-6"><PageHeader title="Schedules" /><Pending error={loadError} failed="Schedules did not load" onRetry={() => void reload()} label="Loading schedules…" shape="rows" /></div>;
  const act = async (label: string, run: () => Promise<SchedulesResponse>) => {
    setBusy(label); setError(null);
    try { replace(await run()); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const url = (id: string) => `/api/schedules/${id}`;
  const nameOf = (id: string) => projectName(id, projects);
  const openSession = (projectId: string, sessionId: string) => { openSessionNext(projectId, sessionId); onGo('sessions', projectId); };
  const schedules = data.schedules.filter((s) => !leaving.has(s.id));
  const current = schedules.find((s) => s.id === selected) ?? null;
  const runtime = current ? health?.providers.find((p) => p.id === current.providerId) : undefined;
  const edited = editing?.id ? schedules.find((s) => s.id === editing.id) ?? null : null;
  const runNow = (s: ScheduleView) => void act(`run:${s.id}`, () => api<SchedulesResponse>(`${url(s.id)}/run`, { method: 'POST' }));
  const toggle = (s: ScheduleView) => void act(`toggle:${s.id}`, () => api<SchedulesResponse>(url(s.id), { method: 'PATCH', body: { enabled: !s.enabled } }));
  const hold = (id: string, on: boolean) => setLeaving((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next; });
  const remove = (s: ScheduleView) => {
    hold(s.id, true);
    setSelected(null);
    toast({
      title: `Schedule deleted: ${s.title}`, detail: 'Its chats stay.', undo: () => hold(s.id, false),
      commit: async () => { try { replace(await api<SchedulesResponse>(url(s.id), { method: 'DELETE' })); } finally { hold(s.id, false); } },
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Schedules"
        sub="Prompts that run on their own as ordinary chats, with your memory, the project's context and its skills, or the kit's drift check and a weekly report. Each run leaves its result for you to read."
        actions={<Button tone="primary" icon={Plus} disabled={!projects?.length} onClick={() => setEditing({ id: null })}>New schedule</Button>} />
      <Notice tone="warn" title="Runs happen only while ERZA is open, and nobody is there to approve anything">
        Runs use read-only modes, and every approval a run asks for is refused at once.
        <Details label="How schedules run" className="mt-2 border-0 pt-0">
          <ul className="list-disc space-y-0.5 ps-4 text-note">
            <li>A run whose time passed less than {span(data.limits.catchUpMs)} ago runs once when the app starts again; older ones are logged as missed.</li>
            <li>A new or changed schedule must pass one Run now before it can be turned on.</li>
            <li>After {data.limits.failureLimit} failed runs in a row a schedule turns itself off.</li>
            <li>At most {data.limits.concurrency} scheduled runs go at once.</li>
            {data.limits.retryMinutes.length > 0 && <li>A run that fails on a network or provider blip before doing anything is tried again after {data.limits.retryMinutes.join(', ')} minutes; a usage limit is not.</li>}
          </ul>
        </Details>
      </Notice>
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {editing && projects && (
        <ScheduleForm key={editing.id ?? editing.ritual?.label ?? 'new'} data={data} health={health} projects={projects} initial={edited} ritual={editing.ritual} workflow={editing.workflow} projectId={project?.id ?? null}
          onSaved={(r) => { replace(r); setEditing(null); }} onCancel={() => setEditing(null)} />
      )}
      <div className={cx('grid grid-cols-[minmax(0,1fr)] gap-5', current && 'xl:grid-cols-[minmax(0,1fr)_var(--panel-w)]')}>
        <Bay title="Schedules" count={schedules.length} columns={SCHEDULE_COLUMNS}
          empty={(
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <CalendarClock aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" />
                <div><div className="text-item font-semibold">No schedule yet</div><p className="text-body text-muted">Write a prompt once and ERZA runs it for you at a set time, then leaves the result for you to read. Start from one of these, or press New schedule.</p></div>
              </div>
              <ul aria-label="Ready-made schedules" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {RITUALS.map((r) => (
                  <li key={r.label} className="surface flex flex-col gap-2 rounded-panel p-4">
                    <span className="text-item font-semibold">{r.title}</span>
                    <span className="text-meta text-muted">{cadenceText({ kind: 'daily', at: r.at, days: r.days })}</span>
                    <p className="line-clamp-3 flex-1 text-note text-muted">{r.prompt}</p>
                    <Button icon={Plus} disabled={!projects?.length} onClick={() => setEditing({ id: null, ritual: r })} className="self-start">Use this</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}>
          {schedules.map((s) => (
            <ScheduleRow key={s.id} s={s} machineZone={data.machineTimeZone} projectName={nameOf(s.projectId)} busy={busy} selected={s.id === selected}
              onSelect={() => setSelected(s.id === selected ? null : s.id)}
              onRun={() => runNow(s)} onToggle={() => toggle(s)} />
          ))}
        </Bay>
        {current && (
          <DetailPanel label="Schedule detail" anchor={current.id} onClose={() => setSelected(null)}>
            <DetailHead title={<Bidi>{current.title}</Bidi>} look={scheduleLook(current)}
              summary={<>{triggerText(current, data.machineTimeZone)}, {current.job ? 'runs the job below in' : 'runs the prompt below in'} <ProjectMark id={current.projectId} name={<Bidi>{nameOf(current.projectId)}</Bidi>} /> on its own and leaves {current.job ? 'what it finds' : 'the answer as a draft'} for you.</>}
              where={<>Next run: {nextRunText(current, data.machineTimeZone)}{current.runs[0] && <> · last run: <StateText look={lookOf(OUTCOME, current.runs[0].outcome)} /></>}</>} />
            {current.disabledReason && <Notice tone="bad" title="Turned off after repeated failures"><Bidi>{current.disabledReason}</Bidi></Notice>}
            {current.running?.sessionId ? (
              <NextStep note="It is running now.">
                <Button tone="primary" icon={Play} onClick={() => openSession(current.projectId, current.running!.sessionId!)}>Watch the running chat</Button>
              </NextStep>
            ) : !current.trust ? (
              <NextStep note="Runs once now so you can check the result. When that run passes, you can turn it on.">
                <Button tone="primary" icon={Zap} busy={busy === `run:${current.id}`} disabled={!!current.running} onClick={() => runNow(current)}>Run it now</Button>
              </NextStep>
            ) : !current.enabled ? (
              <NextStep note={current.disabledReason ? 'Turn it back on once the cause is fixed.' : `Then it runs ${triggerText(current).toLowerCase()}${current.event ? '' : zoneNote(current.timeZone, data.machineTimeZone)} while ERZA is open.`}>
                <Button tone="primary" icon={Play} busy={busy === `toggle:${current.id}`} onClick={() => toggle(current)}>{current.disabledReason ? 'Turn it back on' : 'Turn it on'}</Button>
                <Button tone="quiet" icon={Zap} busy={busy === `run:${current.id}`} disabled={!!current.running} onClick={() => runNow(current)}>Run now</Button>
              </NextStep>
            ) : (
              <NextStep note="Starts one extra run now; the schedule stays as it is.">
                <Button icon={Zap} busy={busy === `run:${current.id}`} disabled={!!current.running} onClick={() => runNow(current)}>Run now</Button>
                <Button tone="quiet" icon={Pause} busy={busy === `toggle:${current.id}`} onClick={() => toggle(current)}>Pause</Button>
              </NextStep>
            )}
            <section className="space-y-1.5">
              <h3 className="text-body font-semibold text-muted">Prompt</h3>
              <Bidi as="p" className="rounded-panel bg-sunk px-3 py-2 text-note break-words whitespace-pre-wrap">{current.prompt}</Bidi>
            </section>
            {runtime?.capabilities.mcp && !runtime.capabilities.mcpOnlyProject && (
              <Notice tone="warn" title={`${runtime.name} also loads its own MCP servers`}>Each run gets the MCP servers from {runtime.name}'s own configuration as well as the connections chosen here; ERZA cannot keep those out of an unattended run.</Notice>
            )}
            <section className="space-y-2">
              <h3 className="text-item font-semibold">Run history</h3>
              <RunHistory runs={current.runs} onOpen={(id) => openSession(current.projectId, id)} />
            </section>
            <Details>
              <Facts rows={[
                ['Project', <ProjectMark key="p" id={current.projectId} name={<Bidi>{nameOf(current.projectId)}</Bidi>} />],
                ['When', triggerText(current, data.machineTimeZone)],
                ['Agent', current.job ? 'ERZA itself, no agent chat' : `${runtime?.name ?? current.providerId}, ${current.mode}`],
                ['Connections', current.connections.length ? <Bidi key="c">{current.connections.join(', ')}</Bidi> : 'None'],
                ['Manual run', current.trust
                  ? <button key="t" type="button" className="text-live hover:underline" onClick={() => openSession(current.projectId, current.trust!.sessionId)}>Passed <When at={current.trust.at} /></button>
                  : NEEDS_TRUST],
              ]} />
            </Details>
            <div className="flex flex-wrap gap-2">
              <Button icon={Pencil} onClick={() => setEditing({ id: current.id })}>Edit</Button>
              <Button tone="danger" icon={Trash2} onClick={() => remove(current)}>Delete</Button>
            </div>
          </DetailPanel>
        )}
      </div>
    </div>
  );
}

const SCHEDULE_COLUMNS = [
  { label: 'Title', className: 'sm:w-40' }, { label: 'Project', className: 'sm:w-32' }, { label: 'When', className: 'sm:w-40' },
  { label: 'Next run', className: 'sm:w-36' }, { label: 'Last run', className: 'sm:min-w-24 sm:flex-1' },
];

function ScheduleRow({ s, machineZone, projectName, busy, selected, onSelect, onRun, onToggle }: {
  s: ScheduleView; machineZone: string; projectName: string; busy: string | null; selected: boolean; onSelect: () => void; onRun: () => void; onToggle: () => void;
}) {
  const last = s.runs[0];
  return (
    <Strip state={<StateCell look={scheduleLook(s)} size="sm" />} selected={selected} onSelect={onSelect} label={`Schedule: ${s.title}`}
      actions={(
        <>
          <Button icon={Zap} busy={busy === `run:${s.id}`} disabled={!!s.running} onClick={onRun} title={s.running ? 'The previous run is still going' : 'Start a run now'}>Run now</Button>
          <Button tone="quiet" icon={s.enabled ? Pause : Play} busy={busy === `toggle:${s.id}`} disabled={!s.enabled && !s.trust} title={!s.enabled && !s.trust ? NEEDS_TRUST : undefined} onClick={onToggle}>{s.enabled ? 'Pause' : 'Turn on'}</Button>
        </>
      )}>
      <Field label="Title" className="sm:w-40"><Bidi line>{s.title}</Bidi></Field>
      <Field label="Project" className="sm:w-32" title={projectName}><ProjectMark id={s.projectId} name={<Bidi>{projectName}</Bidi>} className="max-w-full" /></Field>
      <Field label="When" className="sm:w-40">{triggerText(s, machineZone)}</Field>
      <Field label="Next run" className="sm:w-36" title={exactly(s.nextDue)}>{nextRunText(s, machineZone)}</Field>
      <Field label="Last run" className="sm:min-w-24 sm:flex-1">{last ? <StateText look={lookOf(OUTCOME, last.outcome)} /> : 'None yet'}</Field>
    </Strip>
  );
}
