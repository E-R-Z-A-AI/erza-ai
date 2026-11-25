import { Save, X } from 'lucide-react';
import { useState } from 'react';
import { APP_EVENT_NAMES, type AppEventName, type HealthResponse, type ProjectListItem, type ProjectMcpResponse, type ScheduleCadence, type ScheduleJob, type SchedulesResponse, type ScheduleView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import type { WorkflowSummary } from '../../../../contracts/workflows.ts';
import { Bidi, Button, INPUT, Notice, Panel, TEXTAREA, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { CronField } from './CronField.tsx';
import { EVENTS, WEEKDAYS } from './look.ts';
import { RITUALS, type Ritual } from './rituals.ts';

const SELECT = 'mt-1 h-9 w-full rounded-full border border-field bg-bubble px-3.5 text-body text-ink';
const LABEL = 'block text-meta font-medium text-faint';
const ALL_DAYS = WEEKDAYS.map((_, i) => i);
const ZONES = Intl.supportedValuesOf('timeZone');
const RUNS: { job: ScheduleJob | null; label: string; note: string }[] = [
  { job: null, label: 'An agent prompt', note: 'An agent chat runs your prompt, read-only.' },
  { job: 'kit-drift', label: 'Kit drift check', note: "The kit's drift check; each finding is drafted as a doc change that waits in the Inbox for your approval. Nothing is written before you approve." },
  { job: 'weekly-report', label: 'Weekly report', note: "The chat model writes the project's week from git and the kit's numbers, facts only, for you. It never reaches an agent." },
  { job: 'agile-digest', label: 'Daily digest', note: 'What the agents did and what waits on you, built from the board without a model. It reaches the Inbox only when it changed.' },
  { job: 'agile-review', label: 'Round review', note: "The last ended round's review report, posted to the Inbox once. Needs rounds on for the project." },
  { job: 'agile-retro', label: 'Round retro', note: "The last ended round's retro, posted to the Inbox once. Needs rounds on for the project." },
  { job: 'workflow', label: 'A workflow', note: 'Starts one of your published workflows, with no input. It runs as you and needs no agent chat here.' },
];

// Providers and their modes come from the bridge, narrowed to the ones a run may use with nobody there to approve.
// ritual: a ready-made schedule the new one starts from; the person still reads and saves it.
export function ScheduleForm({ data, health, projects, initial, ritual, workflow, projectId: preferred, onSaved, onCancel }: {
  data: SchedulesResponse; health: HealthResponse | null; projects: ProjectListItem[]; initial: ScheduleView | null; ritual?: Ritual; workflow?: string; projectId: string | null;
  onSaved: (r: SchedulesResponse) => void; onCancel: () => void;
}) {
  const providers = (health?.providers ?? []).flatMap((p) => {
    const allowed = data.providers.find((a) => a.id === p.id);
    const modes = p.modes.filter((m) => allowed?.modes.includes(m.value));
    return allowed && modes.length ? [{ ...p, modes, unattendedDefault: allowed.defaultMode, writing: allowed.writing }] : [];
  }).sort((a, b) => Number(b.tool.found) - Number(a.tool.found));
  const [projectId, setProjectId] = useState(initial?.projectId ?? preferred ?? projects[0]?.id ?? '');
  const [title, setTitle] = useState(initial?.title ?? ritual?.title ?? '');
  const [job, setJob] = useState<ScheduleJob | null>(initial?.job ?? (workflow ? 'workflow' : null));
  const [workflowId, setWorkflowId] = useState(initial?.workflowId ?? workflow ?? '');
  const workflows = useResource<{ workflows: WorkflowSummary[] }>('/api/workflows').data?.workflows.filter((w) => w.publishedVersionId) ?? null;
  const [prompt, setPrompt] = useState(initial?.prompt ?? ritual?.prompt ?? '');
  const [chosen, setChosen] = useState<string | null>(initial?.providerId ?? null);
  const provider = providers.find((p) => p.id === chosen) ?? providers[0] ?? null;
  const [modeByProvider, setModeByProvider] = useState<Record<string, string>>(initial ? { [initial.providerId]: initial.mode } : {});
  const mode = provider ? (modeByProvider[provider.id] ?? provider.unattendedDefault ?? provider.modes[0].value) : '';
  const [kind, setKind] = useState<ScheduleCadence['kind']>(initial?.cadence.kind ?? 'daily');
  const [at, setAt] = useState(initial && (initial.cadence.kind === 'daily' || initial.cadence.kind === 'monthly') ? initial.cadence.at : ritual?.at ?? '08:00');
  const [monthDay, setMonthDay] = useState(initial?.cadence.kind === 'monthly' ? initial.cadence.day : 1);
  const [days, setDays] = useState<number[]>(initial?.cadence.kind === 'daily' ? initial.cadence.days ?? ALL_DAYS : ritual?.days ?? ALL_DAYS);
  const [hours, setHours] = useState(initial?.cadence.kind === 'interval' ? initial.cadence.hours : 24);
  const [every, setEvery] = useState(initial?.cadence.kind === 'minutes' ? initial.cadence.every : 15);
  const [expr, setExpr] = useState(initial?.cadence.kind === 'cron' ? initial.cadence.expr : '');
  const [byEvent, setByEvent] = useState(!!initial?.event);
  const [eventName, setEventName] = useState<AppEventName>(initial?.event?.name ?? 'git-head-moved');
  const [debounce, setDebounce] = useState(initial?.event?.debounceMs !== undefined ? String(initial.event.debounceMs / 1000) : '');
  const [timeZone, setTimeZone] = useState(initial?.timeZone ?? data.machineTimeZone);
  const [connections, setConnections] = useState<string[]>(initial?.connections ?? []);
  const [minutes, setMinutes] = useState(initial?.ceiling?.minutes?.toString() ?? '');
  const [steps, setSteps] = useState(initial?.ceiling?.turns?.toString() ?? '');
  const [onlyChanges, setOnlyChanges] = useState(!!initial?.onlyChanges);
  const [autoModel, setAutoModel] = useState(initial?.executor === 'auto-model');
  const ceilingLimits = data.limits.ceiling;
  const mcp = useResource<ProjectMcpResponse>(projectId ? `/api/projects/${projectId}/mcp` : null).data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const triggersLink = <a className="underline" href={`#/project-settings/${encodeURIComponent(projectId)}`}>this project's settings, under Triggers</a>;
  const minutesOff = kind === 'minutes' && !byEvent && projects.find((p) => p.id === projectId)?.triggers?.minuteSchedules !== true;

  const cadence: ScheduleCadence = kind === 'interval' ? { kind, hours } : kind === 'minutes' ? { kind, every } : kind === 'cron' ? { kind, expr } : kind === 'monthly' ? { kind, at, day: monthDay } : { kind, at, ...(days.length < ALL_DAYS.length ? { days } : {}) };
  const event = byEvent ? { name: eventName, ...(debounce.trim() ? { debounceMs: Math.round(Number(debounce) * 1000) } : {}) } : null;
  const ready = projectId && title.trim() && (job === 'workflow' ? workflowId : job || (prompt.trim() && provider)) && (byEvent || kind !== 'daily' || days.length > 0) && (byEvent || kind !== 'cron' || expr.trim()) && timeZone.trim();
  const save = async () => {
    if (job) {
      setBusy(true); setError(null);
      try { onSaved(await api<SchedulesResponse>(initial ? `/api/schedules/${initial.id}` : '/api/schedules', { method: initial ? 'PATCH' : 'POST', body: { projectId, title, job, ...(job === 'workflow' ? { workflowId } : {}), cadence, event, onlyChanges, timeZone: timeZone.trim() } })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      return;
    }
    if (!provider) return;
    setBusy(true); setError(null);
    const offered = mcp ? { connections: connections.filter((id) => mcp.connections.some((c) => c.id === id)) } : {};
    const ceiling = { minutes: minutes.trim() ? Number(minutes) : null, turns: steps.trim() ? Number(steps) : null };
    const body = { projectId, title, prompt, providerId: provider.id, mode, cadence, event, ceiling, onlyChanges, timeZone: timeZone.trim(), job: null, executor: autoModel ? 'auto-model' : 'fixed', ...offered };
    try {
      onSaved(await api<SchedulesResponse>(initial ? `/api/schedules/${initial.id}` : '/api/schedules', { method: initial ? 'PATCH' : 'POST', body }));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const startFrom = (r: Ritual) => { setTitle(r.title); setJob(null); setPrompt(r.prompt); setByEvent(false); setKind('daily'); setAt(r.at); setDays(r.days); };
  const toggleDay = (d: number) => setDays((list) => (list.includes(d) ? list.filter((x) => x !== d) : [...list, d].sort((a, b) => a - b)));
  const toggleConnection = (id: string) => setConnections((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  return (
    <Panel label={initial ? 'Edit schedule' : 'New schedule'} title={initial ? 'Edit schedule' : 'New schedule'}
      action={<Button tone="quiet" icon={X} onClick={onCancel} aria-label="Close the form" />}>
      <div className="space-y-4 p-4">
        <Notice tone="neutral" title="Nobody is there when it runs">
          It runs only while ERZA is open, in a read-only mode, and any approval it asks for is denied at once. It gets no MCP connection unless you tick one below.
          It starts turned off and can be turned on only after one Run now that passes{initial?.trust ? '; changing the project, prompt, agent, mode or connections asks for that again' : ''}.
        </Notice>
        {!initial && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-meta text-faint">Start from</span>
            {RITUALS.map((r) => <Button key={r.label} tone="quiet" onClick={() => startFrom(r)} aria-pressed={title === r.title && prompt === r.prompt}>{r.label}</Button>)}
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={LABEL}>Project
            <select value={projectId} onChange={(e) => { setProjectId(e.target.value); setConnections([]); }} className={SELECT}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className={LABEL}>Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={data.limits.titleChars} dir="auto" placeholder="Morning brief" className={cx('bidi mt-1', INPUT)} />
          </label>
        </div>
        <div className="space-y-1">
          <div role="radiogroup" aria-label="What runs" className="flex w-fit flex-wrap gap-1 rounded-full bg-sunk p-1 text-meta">
            {RUNS.map((r) => (
              <button key={r.label} type="button" role="radio" aria-checked={job === r.job} onClick={() => setJob(r.job)}
                className={cx('h-7 rounded-full px-2.5 font-medium transition-colors', job === r.job ? 'bg-bubble-hi text-ink' : 'text-muted hover:text-ink')}>
                {r.label}
              </button>
            ))}
          </div>
          <p className="text-meta text-muted">{RUNS.find((r) => r.job === job)?.note}</p>
        </div>
        {job === 'workflow' && (
          <label className={LABEL}>Workflow
            <select value={workflowId} onChange={(e) => setWorkflowId(e.target.value)} className={cx('bidi', SELECT)}>
              <option value="">{workflows === null ? 'Loading…' : workflows.length ? 'Choose a workflow' : 'No published workflow yet'}</option>
              {workflows?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
        )}
        {!job && (<>
        <label className={LABEL}>Prompt
          <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={5} dir="auto" maxLength={data.limits.promptChars}
            placeholder="Read the open items and the notes changed since yesterday, and write me a short brief of what needs my attention today."
            className={cx('mt-1 text-read', TEXTAREA)} />
        </label>
        {providers.length > 0 ? (
          <div role="radiogroup" aria-label="Agent" className="grid auto-cols-fr grid-flow-col gap-1 rounded-full bg-sunk p-1">
            {providers.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={provider?.id === p.id} onClick={() => setChosen(p.id)}
                className={cx('min-h-9 min-w-0 rounded-full px-3 py-1 text-body font-medium transition-colors', provider?.id === p.id ? 'bg-bubble-hi text-ink' : 'text-muted hover:text-ink')}>
                <span className="block truncate">{p.name}</span>
                {!p.tool.found && <span className="block truncate text-note font-normal text-faint">Not installed</span>}
              </button>
            ))}
          </div>
        ) : <p className="text-meta text-muted">{health ? 'No agent here offers a mode that can run unattended.' : 'Checking agents…'}</p>}
        {providers.length > 0 && !providers.some((p) => p.tool.found) && <p className="text-meta text-warn">None of these is installed on this computer, so a run would fail. Install one, or schedule a workflow instead.</p>}
        {provider && (
          <label className={LABEL}>Mode
            <select value={mode} onChange={(e) => setModeByProvider((m) => ({ ...m, [provider.id]: e.target.value }))} className={SELECT}>
              {provider.modes.map((m) => <option key={m.value} value={m.value}>{m.label}{m.value === provider.unattendedDefault ? ' (most restrictive)' : ''}</option>)}
            </select>
            <span className="mt-1 block font-normal text-muted">{provider.modes.find((m) => m.value === mode)?.note}</span>
            {provider.writing.includes(mode) && <span className="mt-1 block font-normal text-warn">This run changes files. It works in a separate copy of the project, inside the Docker sandbox, and runs only commands on the executor's allowlist. Its changes wait under Changes in the Inbox until you bring them in; nothing reaches your project by itself.</span>}
          </label>
        )}
        <label className="flex items-start gap-2 text-body text-ink">
          <input type="checkbox" role="switch" className="mt-1 size-4" checked={autoModel} onChange={(e) => setAutoModel(e.target.checked)} />
          <span>Let ERZA pick the model for each run
            <span className="block text-meta text-muted">It chooses among this agent's models by how big the task is. Turning it on needs a new passed manual run first.</span>
          </span>
        </label>
        <fieldset className="space-y-1.5">
          <legend className="text-meta font-medium text-faint">MCP connections for this schedule</legend>
          {!mcp ? <p className="text-meta text-muted">Loading the project's connections…</p> : mcp.connections.length === 0
            ? <p className="text-meta text-muted">The project has no MCP connection enabled, so the run gets none.</p>
            : mcp.connections.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-body text-ink">
                <input type="checkbox" className="size-4" checked={connections.includes(c.id)} onChange={() => toggleConnection(c.id)} />
                <Bidi>{c.name}</Bidi>
              </label>
            ))}
          {provider?.capabilities.mcp && !provider.capabilities.mcpOnlyProject && <p className="text-meta text-warn">{provider.name} also loads the MCP servers from its own configuration; ERZA cannot keep those out of the run.</p>}
        </fieldset>
        </>)}
        <fieldset className="space-y-2">
          <legend className="text-meta font-medium text-faint">When</legend>
          <div role="radiogroup" aria-label="Trigger" className="flex w-fit gap-1 rounded-full bg-sunk p-1 text-meta">
            {[false, true].map((e) => (
              <button key={String(e)} type="button" role="radio" aria-checked={byEvent === e} onClick={() => setByEvent(e)}
                className={cx('h-7 rounded-full px-2.5 font-medium transition-colors', byEvent === e ? 'bg-bubble-hi text-ink' : 'text-muted hover:text-ink')}>
                {e ? 'When something happens' : 'On a timetable'}
              </button>
            ))}
          </div>
          {byEvent && (
            <div className="flex flex-wrap items-end gap-3">
              <label className={LABEL}>Event
                <select value={eventName} onChange={(e) => setEventName(e.target.value as AppEventName)} className={SELECT}>
                  {APP_EVENT_NAMES.map((n) => <option key={n} value={n}>{EVENTS[n].label}</option>)}
                </select>
                <span className="mt-1 block font-normal text-muted">{EVENTS[eventName].note} Only this project's events count.</span>
              </label>
              <label className={LABEL}>Quiet seconds before it runs
                <input type="number" min={0} max={Math.floor(data.limits.eventDebounceMaxMs / 1000)} value={debounce} onChange={(e) => setDebounce(e.target.value)} placeholder={String(data.limits.eventDebounceMs / 1000)} className={cx('mt-1 w-32', INPUT)} />
                <span className="mt-1 block font-normal text-muted">A burst of events gives one run.</span>
              </label>
            </div>
          )}
          {!byEvent && (<>
          <div role="radiogroup" aria-label="Cadence" className="flex w-fit gap-1 rounded-full bg-sunk p-1 text-meta">
            {(['daily', 'monthly', 'interval', 'minutes', 'cron'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                className={cx('h-7 rounded-full px-2.5 font-medium transition-colors', kind === k ? 'bg-bubble-hi text-ink' : 'text-muted hover:text-ink')}>
                {k === 'daily' ? 'At a time of day' : k === 'monthly' ? 'Once a month' : k === 'interval' ? 'Every few hours' : k === 'minutes' ? 'Every few minutes' : 'Cron'}
              </button>
            ))}
          </div>
          {kind === 'daily' ? (
            <div className="flex flex-wrap items-end gap-3">
              <label className={LABEL}>Time
                <input type="time" value={at} onChange={(e) => setAt(e.target.value)} className={cx('mt-1 w-32', INPUT)} />
              </label>
              <div role="group" aria-label="Days" className="flex flex-wrap gap-1">
                {WEEKDAYS.map((name, d) => (
                  <button key={name} type="button" aria-pressed={days.includes(d)} onClick={() => toggleDay(d)}
                    className={cx('h-9 w-11 rounded-cell border text-meta font-medium transition-colors', days.includes(d) ? 'border-live bg-live-soft text-ink' : 'border-rule-strong text-muted hover:text-ink')}>
                    {name}
                  </button>
                ))}
              </div>
              {days.length === 0 && <span className="text-meta text-bad">Pick at least one day.</span>}
            </div>
          ) : kind === 'monthly' ? (
            <div className="flex flex-wrap items-end gap-3">
              <label className={LABEL}>Day of the month
                <input type="number" min={1} max={31} value={monthDay} onChange={(e) => setMonthDay(Math.min(31, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))} className={cx('mt-1 w-24', INPUT)} />
              </label>
              <label className={LABEL}>Time
                <input type="time" value={at} onChange={(e) => setAt(e.target.value)} className={cx('mt-1 w-32', INPUT)} />
              </label>
              {monthDay > 28 && <span className="text-meta text-muted">In a shorter month it runs on the last day.</span>}
            </div>
          ) : kind === 'cron' ? (
            <CronField expr={expr} timeZone={timeZone} machineZone={data.machineTimeZone} labelClass={LABEL} onChange={setExpr} />
          ) : kind === 'minutes' ? (
            <div className="space-y-2">
              <label className={LABEL}>Minutes between runs (needs a daily spend limit)
                <input type="number" min={data.limits.minIntervalMinutes} max={59} value={every} onChange={(e) => setEvery(Math.trunc(Number(e.target.value)))} className={cx('mt-1 w-32', INPUT)} />
              </label>
              {minutesOff && <Notice tone="warn" title="Off in this project">Schedules every few minutes start runs only in a project that turned them on. Turn them on in {triggersLink}.</Notice>}
            </div>
          ) : (
            <label className={LABEL}>Hours between runs
              <input type="number" min={1} max={data.limits.maxIntervalHours} value={hours} onChange={(e) => setHours(Math.trunc(Number(e.target.value)))} className={cx('mt-1 w-32', INPUT)} />
            </label>
          )}
          {kind !== 'interval' && kind !== 'minutes' && (
            <label className={LABEL}>Time zone
              <input list="schedule-time-zones" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} spellCheck={false} className={cx('mt-1 w-64 max-w-full', INPUT)} />
              <datalist id="schedule-time-zones">{ZONES.map((z) => <option key={z} value={z} />)}</datalist>
              <span className="mt-1 block font-normal text-muted">{timeZone === data.machineTimeZone ? "Your computer's time zone." : `Your computer is on ${data.machineTimeZone}; the time above is read in ${timeZone || 'the zone you name'}.`}</span>
            </label>
          )}
          </>)}
        </fieldset>
        {!job && <fieldset className="space-y-1.5">
          <legend className="text-meta font-medium text-faint">Stop after</legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className={LABEL}>Minutes
              <input type="number" min={1} max={ceilingLimits.maxMinutes} value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder={ceilingLimits.minutes ? String(ceilingLimits.minutes) : ''} className={cx('mt-1 w-32', INPUT)} />
            </label>
            <label className={LABEL}>Steps
              <input type="number" min={1} max={ceilingLimits.maxTurns} value={steps} onChange={(e) => setSteps(e.target.value)} placeholder={ceilingLimits.turns ? String(ceilingLimits.turns) : ''} className={cx('mt-1 w-32', INPUT)} />
            </label>
          </div>
          <p className="text-meta text-muted">
            Left empty, a run stops after {ceilingLimits.minutes ?? 'no limit of'} minutes or {ceilingLimits.turns ?? 'no limit of'} steps{ceilingLimits.budgetUsd ? `, or once it has cost about $${ceilingLimits.budgetUsd}` : ''}. At most {ceilingLimits.maxMinutes} minutes and {ceilingLimits.maxTurns} steps.
            Minutes apply to every agent; steps and cost only where the agent can be limited that way. A run that stops at its limit is not counted as failed.
          </p>
        </fieldset>}
        <label className="flex items-start gap-2 text-body text-ink">
          <input type="checkbox" className="mt-1 size-4" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} />
          <span>Only tell me when something changed
            <span className="block text-meta text-muted">A run with the same result as the last one, or that says there is nothing new, sends no note. It still shows in the history as "Nothing new". Failures are always reported.</span>
          </span>
        </label>
        {error && <Notice tone="bad" title="Could not save the schedule">{error}{kind === 'minutes' && <> Project opt-ins are in {triggersLink}.</>}</Notice>}
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button tone="primary" icon={Save} busy={busy} disabled={!ready} onClick={() => void save()}>{initial ? 'Save changes' : 'Create schedule'}</Button>
        </div>
      </div>
    </Panel>
  );
}
