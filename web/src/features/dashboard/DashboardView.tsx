import { ArrowRight, BarChart3, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DASHBOARD_RANGES, type DashboardActivity, type DashboardRange, type DashboardResponse, type HealthResponse, type ProjectListItem } from '../../../../contracts/api.ts';
import { projectName } from '../../shared/personalSpace.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, EmptyState, Notice, PageHeader, Pending, ProjectMark, Tabs, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { BriefAction } from './BriefPanel.tsx';
import type { DrillAsk } from './DrillList.tsx';
import { RANGE_LABEL } from './model.ts';
import { useRemembered } from './prefs.ts';
import { KitNumbersPanel } from '../kit-numbers/index.ts';
import { ApprovalsSection } from './sections/ApprovalsSection.tsx';
import { CarriersSection } from './sections/CarriersSection.tsx';
import { KnowingSection } from './sections/KnowingSection.tsx';
import { nextMove } from './nextMove.ts';
import { NextMove } from './sections/NextMove.tsx';
import { NowStrip } from './sections/NowStrip.tsx';
import { OutcomesSection } from './sections/OutcomesSection.tsx';
import { OverviewSection } from './sections/OverviewSection.tsx';
import { SchedulesSection } from './sections/SchedulesSection.tsx';
import { SetupLine } from './sections/SetupLine.tsx';
import { UsageSection } from './sections/UsageSection.tsx';
import { Segmented } from './Segmented.tsx';
import { DASHBOARD_TABS, TAB_LABEL, type DashboardTab } from './tabs.ts';
import { whileVisible } from '../../shared/visible.ts';

const SCOPES = ['all', 'project'] as const;
type Scope = (typeof SCOPES)[number];

export function DashboardView({ project, projects, health, onGo }: { project: ProjectListItem | null; projects: ProjectListItem[] | null; health: HealthResponse | null; onGo: (view: string, projectId?: string | null) => void }) {
  const [range, setRange] = useRemembered<DashboardRange>('acc-dashboard-range', '7d', DASHBOARD_RANGES);
  const [chosen, setScope] = useRemembered<Scope>('acc-dashboard-scope', 'all', SCOPES);
  const scope: Scope = project ? chosen : 'all';
  const projectId = scope === 'project' ? project!.id : null;
  const [tab, setTab] = useRemembered<DashboardTab>('acc-dashboard-tab', 'overview', DASHBOARD_TABS);
  const [drill, setDrill] = useState<DrillAsk | null>(null);
  const setup = useResource<DashboardResponse>('/api/dashboard');
  const activity = useResource<DashboardActivity>(`/api/dashboard/activity?range=${range}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`);
  const reload = activity.reload;

  useEffect(() => {
    return whileVisible(() => { void reload(); }, settings.dashboardPollMs);
  }, [reload]);
  useEffect(() => setDrill(null), [range, projectId, tab]);

  const names = (id: string) => health?.providers.find((p) => p.id === id)?.name ?? id;
  const nameOf = (id: string) => projectName(id, projects);
  const refresh = () => { void activity.reload(); void setup.reload(); };
  const a = activity.data;
  const scopeText = projectId ? `${project!.name} only` : 'all projects';

  const controls = (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
      {project && (
        <Segmented label="Show" value={scope} onChange={setScope} className="max-sm:w-full"
          choices={[{ value: 'all', label: 'All projects' }, { value: 'project', label: <ProjectMark id={project.id} name={<Bidi>{project.name}</Bidi>} className="max-w-48" />, title: `Only ${project.name}` }]} />
      )}
      <Segmented label="Period" value={range} onChange={setRange} className="max-sm:w-full" choices={DASHBOARD_RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))} />
      {setup.data && a && <BriefAction setup={setup.data} activity={a} projectId={projectId ?? project?.id ?? null} scope={scopeText} onGo={onGo} />}
      <Button icon={RefreshCw} onClick={refresh}>Refresh</Button>
    </div>
  );
  // What needs the person and where the setup stands: the start of Overview, and all a page with no session yet has.
  const move = a && setup.data ? nextMove(setup.data.layers, a.now) : null;
  const now = a && (
    <>
      {move && <NextMove move={move} onGo={onGo} />}
      <NowStrip now={a.now} scoped={projectId !== null} projectName={nameOf} onGo={onGo} />
      {setup.data && <SetupLine setup={setup.data} scoped={projectId !== null} onGo={onGo} except={move?.layer} />}
    </>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard"
        sub={<>How the work went across <span className="text-ink">{projectId ? <ProjectMark id={projectId} name={<Bidi>{project!.name}</Bidi>} className="align-bottom" /> : 'all projects'}</span>. <span role="status" className="text-faint">{a ? <>Updated <When at={a.generatedAt} />.</> : 'Reading the figures…'}</span></>}
        actions={controls} />
      {a && activity.error && <Notice tone="warn" title="Could not refresh the figures" onRetry={refresh}>{activity.error}</Notice>}
      {!a && <Pending error={activity.error} failed="Could not read the figures" onRetry={refresh} label="Reading the figures…" rows={4} />}
      {a && (
        <>
          {a.usage.from === null ? (
            <>
              {now}
              <EmptyState icon={BarChart3} title={projectId ? 'No chat has run in this project yet' : 'No chat has run yet'}
                action={<Button icon={ArrowRight} onClick={() => onGo(projectId ? 'sessions' : 'home', projectId)}>New chat</Button>}>
                Once agents work, this page charts what they spent, how their chats ended, what they asked you and how long they waited, and where the work goes.
              </EmptyState>
              {a.schedules.length > 0 && <SchedulesSection a={a} names={names} onGo={onGo} drill={drill} setDrill={setDrill} />}
              {a.knowledge.length > 0 && <KnowingSection a={a} names={names} onGo={onGo} drill={drill} setDrill={setDrill} onIndexed={activity.reload} />}
            </>
          ) : (<>
          <Tabs label="Dashboard sections" value={tab} onChange={setTab} tabs={DASHBOARD_TABS.map((t) => ({ value: t, label: TAB_LABEL[t], ...(t === 'schedules' && a.schedules.length ? { count: a.schedules.length } : {}) }))} />
          {tab === 'overview' && <div className="space-y-6">{now}<OverviewSection a={a} onOpen={setTab} /></div>}
          {tab === 'cost' && <UsageSection a={a} names={names} onGo={onGo} drill={drill} setDrill={setDrill} />}
          {tab === 'kit' && <KitNumbersPanel projectId={projectId} projectName={project?.name ?? null} />}
          {tab === 'results' && <OutcomesSection a={a} names={names} onGo={onGo} drill={drill} setDrill={setDrill} />}
          {tab === 'approvals' && <ApprovalsSection a={a} names={names} onGo={onGo} drill={drill} setDrill={setDrill} projectName={nameOf} />}
          {tab === 'schedules' && <SchedulesSection a={a} names={names} onGo={onGo} drill={drill} setDrill={setDrill} />}
          {tab === 'work' && <CarriersSection a={a} names={names} onGo={onGo} drill={drill} setDrill={setDrill} onOpenProject={(id) => { setScope('project'); onGo('dashboard', id); }} />}
          {tab === 'knowledge' && <KnowingSection a={a} names={names} onGo={onGo} drill={drill} setDrill={setDrill} onIndexed={activity.reload} />}
          </>)}
        </>
      )}
    </div>
  );
}
