import { Bot, CheckCircle2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HarnessWorkspace, KitState, OverviewResponse, ProjectListItem, TasksResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { saveDraft } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, NextStep, Notice, PageHeader, Panel, Pending, Tabs, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { Findings, KitPanel } from '../overview/index.ts';
import { KitAdvanced } from './KitAdvanced.tsx';
import { KitFileView, KitTree } from './KitFiles.tsx';
import { GuardRows, HeldFiles, Lately } from './KitNow.tsx';
import { checks, guards, holdingTasks, isGuardOff, kitDoes, lately } from './kitSummary.ts';

const ADVANCED = 'acc-kit-advanced';
const readAdvanced = () => { try { return localStorage.getItem(ADVANCED) === 'on'; } catch { return false; } };
const keepAdvanced = (on: boolean) => { try { localStorage.setItem(ADVANCED, on ? 'on' : 'off'); } catch { /* not kept */ } };

export function KitView({ project, onGo, onChanged }: { project: ProjectListItem; onGo: (view: string) => void; onChanged: () => void | Promise<void> }) {
  const id = project.id;
  const overview = useResource<OverviewResponse>(`/api/projects/${id}/overview`);
  const state = useResource<KitState>(`/api/projects/${id}/kit`);
  const installed = !!state.data && state.data.layout !== 'none';
  const ws = useResource<HarnessWorkspace>(installed ? `/api/projects/${id}/harness` : null);
  const tasks = useResource<TasksResponse>(installed ? `/api/projects/${id}/tasks` : null);
  const taskRows = tasks.data?.tasks;
  const [advanced, setAdvanced] = useState(readAdvanced);
  const [open, setOpen] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const tried = useRef(false);
  const { replace } = overview;

  const readReport = useCallback(async () => {
    setReading(true);
    try { replace(await api<OverviewResponse>(`/api/projects/${id}/report`, { method: 'POST' })); setReadError(null); void tasks.reload(); }
    catch (e) { setReadError((e as Error).message); }
    finally { setReading(false); }
  }, [id, replace, tasks.reload]);

  // The guards' state comes from the kit's own report; it is read once on opening, as the Overview does.
  useEffect(() => {
    const o = overview.data;
    if (!o || tried.current) return;
    tried.current = true;
    if (!o.report && !o.reportError && o.harness.layout !== 'none') void readReport();
  }, [overview.data, readReport]);

  const pick = (tab: 'summary' | 'advanced') => { keepAdvanced(tab === 'advanced'); setAdvanced(tab === 'advanced'); };
  const refresh = async () => { await Promise.all([overview.reload(), state.reload()]); await onChanged(); };
  const header = (
    <PageHeader title="Kit"
      sub={<>The Agent Harness Kit in <Bidi>{project.name}</Bidi>: what it does here, what it is guarding right now, and its files.</>}
      actions={installed ? <Button icon={RefreshCw} busy={reading} onClick={() => void readReport()}>Read again</Button> : undefined} />
  );
  const error = state.error ?? overview.error;
  const o = overview.data;
  const s = state.data;
  if (!o || !s) return <div className="space-y-6">{header}<Pending error={error} failed="Could not read the kit here" onRetry={() => void refresh()} label="Reading the kit in this project…" shape="rows" /></div>;

  const panel = <KitPanel projectId={id} layout={s.layout} installed={o.harness.version} git={o.git.isRepository} repair={installed && isGuardOff(o)} onChanged={refresh} onSessions={() => onGo('sessions')} />;
  if (!installed) {
    return (
      <div className="space-y-6">
        {header}
        <p className="max-w-[70ch] text-body text-ink">This project does not have the kit yet. Once installed, it lives in the project's own files, and this screen shows what it guards.</p>
        {panel}
      </div>
    );
  }

  const does = kitDoes(s);
  const held = holdingTasks(o.report?.tasks ?? []);
  const rows = new Map((taskRows ?? []).map((t) => [t.id, t]));
  const startInit = () => { saveDraft(id, '/harness-init'); onGo('sessions'); };
  const files = (
    <div className={cx('grid gap-5', open && 'xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]')}>
      <KitTree files={s.files} truncated={s.truncated} selected={open} onOpen={setOpen} advanced={advanced} />
      {open && <KitFileView projectId={id} path={open} onClose={() => setOpen(null)} />}
    </div>
  );
  const problems = o.report && (o.report.doctor.errors.length > 0 || o.report.doctor.warnings.length > 0);
  return (
    <div className="space-y-8">
      {header}
      <Tabs label="Kit views" value={advanced ? 'advanced' : 'summary'} onChange={pick}
        tabs={[{ value: 'summary', label: 'Summary' }, { value: 'advanced', label: 'Advanced' }]} />
      {(readError || o.reportError) && <Notice tone="warn" title="The kit's report could not be read, so some states are unknown" onRetry={() => void readReport()}>{readError ?? o.reportError}</Notice>}
      {reading && !o.report && <div className="text-body text-muted" role="status">Reading the kit's report…</div>}
      {advanced ? <KitAdvanced projectId={id} state={s} overview={o} onReload={() => void readReport()} reloading={reading} /> : <>
      {panel}
      {s.scopes === 0 && (
        <Panel title="Finish setting up the kit" label="Finish setup">
          <div className="space-y-3 p-4">
            <p className="max-w-[75ch] text-body text-ink">The kit does not know this project's parts yet, so it cannot check the build and tests. An agent chat running <code>/harness-init</code> reads the project and fills that in.</p>
            <NextStep note="Opens Chats with /harness-init typed in; nothing starts until you send it.">
              <Button tone="primary" icon={Bot} onClick={startInit}>Finish setup with /harness-init</Button>
            </NextStep>
          </div>
        </Panel>
      )}

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-8">
          <section aria-label="What the kit does here" className="space-y-2">
            <h2 className="text-heading font-semibold">What it does here</h2>
            <ul className="space-y-1.5 surface rounded-panel p-4 shadow-card">
              {does.map((line) => <li key={line} className="flex gap-2 text-body"><CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-faint" />{line}</li>)}
              {!does.length && <li className="text-body text-muted">None of the kit's working parts are in place here.</li>}
            </ul>
            <p className="text-meta text-faint">Installed{s.installedOn ? ` on ${s.installedOn}` : ''}. Everything here is read from this project's own files.</p>
          </section>
          <GuardRows title="Who it guards" rows={guards(o, s, reading && !o.report)} />
          <GuardRows title="Checks" rows={checks(o, reading && !o.report)} />
        </div>
        <div className="min-w-0 space-y-8">
          <HeldFiles tasks={held} rows={rows} known={!!o.report} />
          <Lately items={lately(o, ws.data, s, settings.kitRecentShown)} />
        </div>
      </div>

      {problems && (
        <section aria-label="Kit problems" className="grid gap-4 xl:grid-cols-2">
          <Findings title="Problems" items={o.report!.doctor.errors} empty="No problems." tone="bad"
            lead={(n) => `The kit's check found ${n === 1 ? 'one thing' : `${n} things`} to fix in this project's kit files. An agent can fix ${n === 1 ? 'it' : 'them'}: the exact messages are under Details.`} />
          <Findings title="Smaller issues" items={o.report!.doctor.warnings} empty="No smaller issues." tone="warn"
            lead={(n) => `${n === 1 ? 'One thing' : `${n} things`} the kit suggests tidying; nothing is blocked. The exact messages are under Details.`} />
        </section>
      )}
      </>}
      {files}
    </div>
  );
}
