import { ArrowRight, Play, RefreshCw, Square } from 'lucide-react';
import { ProjectLinks } from '../workflows/project-run/index.ts';
import { ProjectCardPanel } from './ProjectCardPanel.tsx';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { claimsDone, type Attention, type Operation, type OperationName, type OverviewResponse, type Status } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { duration, plural, when } from '../../shared/format.ts';
import { settings } from '../../shared/settings.ts';
import { lookOf, READING, STATUS, type StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Button, cx, Details, Field, Notice, Output, PageHeader, Pending, StateCell, Strip, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { Findings } from './Findings.tsx';
import { KitPanel } from './KitPanel.tsx';
import { KitUpdateChip } from './KitUpdateChip.tsx';
import { RunsPanel } from '../what-runs/index.ts';
import { OPERATION, SEVERITY } from './looks.ts';
import { whileVisible } from '../../shared/visible.ts';

const CALM_OBSERVED: StateLook = { ...STATUS.observed, tone: 'neutral' };
const Dot = () => <span aria-hidden className="text-faint">·</span>;

const OPS: { op: OperationName; title: string; does: string; confirm?: string }[] = [
  { op: 'doctor', title: 'Run doctor', does: 'Every harness check: scopes, index, maintenance rows, budgets, handoff streams, hook wiring, task contracts and their evidence.' },
  { op: 'tasks-check', title: 'Check task contracts', does: 'Fields, dependencies, overlapping writes, context budgets, and evidence for tasks in review or done.' },
  { op: 'handoff-validate', title: 'Validate handoff streams', does: 'Required fields, status, dates and size of every open stream.' },
  { op: 'check-index', title: 'Check the generated index', does: 'Whether the generated knowledge index still matches the repository.' },
  { op: 'impact', title: 'Plan verification', does: 'Which scopes your uncommitted changes touch, what they owe, and which gates apply. Runs nothing.' },
  { op: 'build-index', title: 'Rebuild the generated index', does: 'Regenerates the knowledge index from the tracked knowledge files.', confirm: 'Writes .agents/index.generated.json in this repository.' },
  { op: 'verify-execute', title: 'Run verification gates', does: 'Runs the fast gates for the current changes and records the evidence.', confirm: "Runs this project's own build and test commands from .agents/harness/scopes.json, with your permissions. This executes project code." },
  { op: 'verify-full', title: 'Run the full verification', does: 'Also runs the slow commands a scope marks full, such as the whole solution build and tests.', confirm: "Runs this project's own full build and test commands from .agents/harness/scopes.json, with your permissions. This can take a long time." },
];

// Each item opens what it names: a task or stream in Harness, or the findings further down this page.
function attentionTarget(a: Attention): { tab: 'tasks' | 'handoffs'; key: string } | { anchor: string } | null {
  if (a.ref && (a.area === 'tasks' || a.area === 'evidence')) return { tab: 'tasks', key: a.ref };
  if (a.ref && a.area === 'handoff') return { tab: 'handoffs', key: a.ref };
  if (a.area === 'doctor') return { anchor: 'doctor-findings' };
  if (a.area === 'verification') return { anchor: 'last-verification' };
  return null;
}

function evidenceCell(o: OverviewResponse): { status: Status; detail: string } {
  if (!o.report || !o.tasks) return { status: 'unknown', detail: 'Report not loaded' };
  const claims = o.report.tasks.filter((t) => claimsDone(t.state));
  if (claims.length === 0) return { status: 'not-tested', detail: 'No task claims review or done' };
  const bad = claims.filter((t) => t.evidence.status !== 'fresh');
  if (bad.length === 0) return { status: 'verified', detail: `${plural(claims.length, 'claim')} backed by fresh evidence` };
  const stale = bad.filter((t) => t.evidence.status === 'stale').length;
  return { status: stale === bad.length ? 'stale' : 'failed', detail: `${bad.length} of ${plural(claims.length, 'claim')} lack fresh evidence` };
}

export function OverviewView({ projectId, name, onNavigate, onChanged }: { projectId: string; name: string; onNavigate: (view: 'sessions' | 'tasks' | 'skills' | 'artifacts') => void; onChanged: () => void }) {
  const overview = useResource<OverviewResponse>(`/api/projects/${projectId}/overview`);
  const { data, reload, replace } = overview;
  const [actionError, setActionError] = useState<string | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [confirming, setConfirming] = useState<OperationName | null>(null);
  const [starting, setStarting] = useState<OperationName | null>(null);
  const tried = useRef(false);
  const [kitOpen, setKitOpen] = useState(false);

  const loadReport = useCallback(async () => {
    setLoadingReport(true);
    try {
      const fresh = await api<OverviewResponse>(`/api/projects/${projectId}/report`, { method: 'POST' });
      // replace() is bound to this project's path: an answer for a project no longer shown is dropped there.
      replace(fresh);
      setActionError(null);
      onChanged();
    } catch (e) { setActionError((e as Error).message); }
    finally { setLoadingReport(false); }
  }, [projectId, onChanged, replace]);

  // Opening a project reads its report once; afterwards only an explicit action runs anything.
  useEffect(() => {
    if (!data || tried.current) return;
    tried.current = true;
    if (!data.report && !data.reportError && data.harness.layout !== 'none') void loadReport();
  }, [data, loadReport]);

  const running = data?.operations.some((o) => o.status === 'running') ?? false;
  useEffect(() => {
    if (!running) return;
    return whileVisible(() => { void reload(); }, settings.operationPollMs);
  }, [running, reload]);

  const run = async (op: OperationName, confirm: boolean) => {
    setStarting(op);
    try { await api(`/api/projects/${projectId}/operations`, { method: 'POST', body: { op, confirm } }); setConfirming(null); await reload(); }
    catch (e) { setActionError((e as Error).message); }
    finally { setStarting(null); }
  };
  const cancel = async (id: string) => { await api(`/api/operations/${id}/cancel`, { method: 'POST' }).catch((e: Error) => setActionError(e.message)); await reload(); };

  const error = actionError ?? overview.error;
  if (!data) {
    return <div className="space-y-6"><PageHeader title={<Bidi>{name}</Bidi>} /><Pending error={error} failed="Could not load this project" onRetry={() => void reload()} label="Loading project…" rows={5} /></div>;
  }

  const { project, git, harness, report } = data;
  const evidence = evidenceCell(data);
  const cells: { label: string; status: Status; detail: ReactNode }[] = [
    { label: 'Doctor', status: data.statuses.doctor, detail: report ? `${plural(report.doctor.errors.length, 'error')}, ${plural(report.doctor.warnings.length, 'warning')}` : 'Not run since ERZA started' },
    { label: 'Evidence', status: evidence.status, detail: evidence.detail },
    { label: 'Verification', status: data.statuses.verification, detail: report?.verification ? <>Last run <When at={report.verification.started} />{report.verification.head && <> at <span className="font-mono leading-none">{report.verification.head}</span></>}</> : 'No run recorded on this machine' },
    { label: 'Claude hooks', status: data.statuses.claudeHooks, detail: !harness.claudeWiring ? 'Not configured' : !report ? 'Report not loaded' : data.hooksObserved ? `Seen running ${when(data.hooksObserved.at)}` : 'Wired; not yet seen running' },
    { label: 'Codex hooks', status: data.statuses.codexHooks, detail: !harness.codexWiring ? 'Not configured' : !report ? 'Report not loaded' : 'Wired; enforced only once trusted in Codex /hooks' },
  ];
  const lastOf = (op: OperationName) => data.operations.find((o) => o.op === op);
  const anyRun = OPS.some(({ op }) => lastOf(op));
  const openAttention = (a: Attention) => {
    const to = attentionTarget(a);
    if (!to) return;
    if ('anchor' in to) document.getElementById(to.anchor)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else window.location.hash = `/harness/${projectId}/${to.tab}/${encodeURIComponent(to.key)}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={<Bidi>{project.name}</Bidi>}
        sub={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 font-mono text-note break-all" title={project.path}><Bidi path>{project.path}</Bidi></span>
            {git.isRepository
              ? <><Dot /><span title={git.head ? `${git.head.hash} ${git.head.subject}` : undefined}><span className="font-mono">{git.branch}</span></span></>
              : <><Dot /><span>not a git repository</span></>}
            {git.changedFiles !== null && <><Dot /><span>{plural(git.changedFiles, 'changed file')}</span></>}
            <Dot /><span>kit {harness.version ?? <span className="text-faint">version unknown</span>}</span>
            <KitUpdateChip layout={harness.layout} installed={harness.version} onOpen={() => setKitOpen(true)} />
          </span>
        }
        actions={harness.layout !== 'none' && <Button icon={RefreshCw} busy={loadingReport} onClick={() => void loadReport()} title="Reads the kit's report again">Refresh</Button>}
      />

      {error && <Notice tone="bad" title="Request failed">{error}</Notice>}
      {harness.layout === 'earlier' && (
        <Notice tone="warn" title="Earlier kit layout">
          This project uses an earlier kit layout; updating the kit moves its configuration to the current layout.
          <Details className="mt-2 border-0 pt-0">
            <p className="text-meta text-muted">Moves configuration from <code>.claude/</code> to <code>.agents/harness/</code>.</p>
          </Details>
        </Notice>
      )}
      {data.reportError && <Notice tone="bad" title="The harness report could not be read" onRetry={() => void loadReport()}>{data.reportError}</Notice>}
      {loadingReport && !report && <div className="text-body text-muted" role="status">Reading the harness report…</div>}

      <ProjectLinks projectId={projectId} />

      {harness.layout !== 'none' && (
        <section aria-label="Status" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {cells.map((cell) => (
            <div key={cell.label} className="flex min-w-0 flex-col gap-2 surface rounded-panel p-4">
              <div className="text-meta font-medium text-faint">{cell.label}</div>
              <StateCell look={loadingReport && !report && cell.status === 'unknown' ? READING : cell.status === 'observed' ? CALM_OBSERVED : lookOf(STATUS, cell.status)} className="max-w-full self-start" />
              <div className="text-note text-muted">{cell.detail}</div>
            </div>
          ))}
        </section>
      )}
      <KitPanel projectId={projectId} layout={harness.layout} installed={harness.version} git={git.isRepository} brief opened={kitOpen} onChanged={async () => { await reload(); await onChanged(); }} onSessions={() => onNavigate('sessions')} />
      <RunsPanel projectId={projectId} />
      {report && <div className="-mt-3 text-meta text-faint">Report read <When at={data.reportAt} />. A finished chat is not an accepted kit task, and an accepted task is not a verified integration: each has its own row above.</div>}

      {report && (
        <Bay title="Needs attention" count={data.attention.length} empty="Nothing in the report needs attention.">
          {data.attention.map((a, i) => (
            <Strip key={i} state={<StateCell look={lookOf(SEVERITY, a.severity)} size="sm" />}
              actions={attentionTarget(a) && <Button icon={ArrowRight} aria-label={`Open: ${a.text}`} onClick={() => openAttention(a)}>Open</Button>}>
              <div className="px-3 py-1.5 text-meta text-faint sm:w-28">{a.area.charAt(0).toUpperCase() + a.area.slice(1)}</div>
              <Bidi className="min-w-0 flex-1 px-3 py-1.5 text-body break-words">{a.text}</Bidi>
            </Strip>
          ))}
        </Bay>
      )}

      {report && (report.doctor.errors.length > 0 || report.doctor.warnings.length > 0) && (
        <section id="doctor-findings" className="grid grid-cols-1 scroll-mt-8 gap-4 xl:grid-cols-2">
          <Findings title="Doctor errors" items={report.doctor.errors} empty="No errors." tone="bad" />
          <Findings title="Doctor warnings" items={report.doctor.warnings} empty="No warnings." tone="warn" />
        </section>
      )}

      {harness.layout !== 'none' && (
        <Bay title="Harness operations">
          {OPS.map(({ op, title, does, confirm }) => {
            const last = lastOf(op);
            const isRunning = last?.status === 'running';
            return (
              <div key={op}>
                <Strip
                  label={title}
                  state={<StateCell look={last ? lookOf(OPERATION, last.status) : { ...STATUS['not-tested'], label: 'Not run' }} size="sm" />}
                  actions={isRunning
                    ? <Button tone="danger" icon={Square} className="min-w-24" onClick={() => void cancel(last.id)}>Cancel</Button>
                    : <Button icon={Play} className="min-w-24" busy={starting === op} onClick={() => (confirm ? setConfirming(op) : void run(op, false))}>{confirm ? 'Run…' : 'Run'}</Button>}
                >
                  <div className="min-w-0 flex-1 px-3 py-1.5">
                    <div className="text-item font-medium">{title}</div>
                    <div className="text-note text-muted">{does}</div>
                  </div>
                  {anyRun && <Field label="Last run" className="sm:w-40">{last ? `${when(last.startedAt)}${last.durationMs != null ? ` · ${duration(last.durationMs)}` : ''}` : '—'}</Field>}
                </Strip>
                {((confirming === op && confirm) || (last && last.status !== 'running')) && (
                  <div className="space-y-1 px-3 pb-2">
                    {confirming === op && confirm && (
                      <Notice tone="warn" title="Confirm" action={<div className="flex gap-2"><Button tone="primary" busy={starting === op} onClick={() => void run(op, true)}>Run it</Button><Button tone="quiet" onClick={() => setConfirming(null)}>Back</Button></div>}>{confirm}</Notice>
                    )}
                    {last && last.status !== 'running' && <OperationResult op={last} />}
                  </div>
                )}
              </div>
            );
          })}
        </Bay>
      )}

      {report?.verification && (
        <div id="last-verification" className="scroll-mt-8"><Bay title="Last verification run" count={report.verification.results.length} empty="The run executed no command: no scope owning the changed paths declares one.">
          {report.verification.results.map((r, i) => (
            <Strip key={i} state={<StateCell look={r.passed ? OPERATION.passed : OPERATION.failed} size="sm" />}>
              <div className="px-3 py-1.5 text-note text-muted sm:w-28">{r.operation}</div>
              <code className="min-w-0 flex-1 truncate px-3 py-1.5 text-note" title={r.command}>{r.command}</code>
              <Field label="Took" className="sm:w-24">{r.seconds != null ? `${r.seconds} s` : '—'}</Field>
            </Strip>
          ))}
        </Bay></div>
      )}

      <ProjectCardPanel projectId={projectId} />

      <section aria-label="Project work" className="flex flex-wrap items-center gap-x-5 gap-y-2 surface rounded-panel px-4 py-3 text-body text-muted">
        <span>{plural(data.activeSessions, 'chat')} running here.</span>
        <span>{plural(project.enabledSkills.length, 'skill')} and {plural(project.enabledMcp.length, 'MCP connection')} enabled.</span>
        <button type="button" className="min-h-6 text-live underline-offset-2 hover:underline" onClick={() => onNavigate('sessions')}>Open chats</button>
        {harness.layout !== 'none' && <button type="button" className="min-h-6 text-live underline-offset-2 hover:underline" onClick={() => onNavigate('tasks')}>Open Harness</button>}
        <button type="button" className="min-h-6 text-live underline-offset-2 hover:underline" onClick={() => onNavigate('skills')}>Choose skills</button>
        <button type="button" className="min-h-6 text-live underline-offset-2 hover:underline" onClick={() => onNavigate('artifacts')}>Open artifacts</button>
      </section>
    </div>
  );
}

function OperationResult({ op }: { op: Operation }) {
  const json = op.json && typeof op.json === 'object' ? (op.json as Record<string, unknown>) : null;
  const errors = json && Array.isArray(json.errors) ? json.errors.filter((e): e is string => typeof e === 'string') : [];
  const plan = op.op === 'impact' && json && Array.isArray(json.verification) ? (json.verification as { operation?: unknown; command?: unknown }[]) : null;
  const look = lookOf(OPERATION, op.status);
  return (
    <div className="ms-0 space-y-1.5 ps-0 sm:ms-[calc(var(--state-col)_-_6px)]">
      <div className="text-note text-muted"><span className={look.tone === 'ok' ? 'text-ok' : look.tone === 'bad' ? 'text-bad' : 'text-muted'}>{op.message}</span>{op.exitCode !== null && <> Exit code {op.exitCode}.</>}{op.truncated && ' Output was cut at the size limit.'}</div>
      {errors.length > 0 && <ul className="space-y-0.5 text-note">{errors.map((e, i) => <li key={i}><Bidi>{e}</Bidi></li>)}</ul>}
      {plan && (plan.length === 0 ? <div className="text-note text-muted">No gate applies to the current changes.</div> : <ul className="space-y-0.5 font-mono text-meta">{plan.map((p, i) => <li key={i}>{String(p.operation ?? '')}: {String(p.command ?? '')}</li>)}</ul>)}
      <Output label="Output" text={op.stdout} />
      <Output label="Error output" text={op.stderr} />
    </div>
  );
}
