import { Activity, AppWindow, CircleUserRound, BookOpen, Brain, CalendarClock, CircleHelp, Boxes, Cpu, FileText, FlaskConical, FolderGit2, Gauge, Inbox, MessageSquare, KanbanSquare, LayoutList, Layers, Network, Package, Plug, Search, Settings, ShieldCheck, SlidersHorizontal, Sparkles, SquareTerminal, Users, Workflow, type LucideIcon } from 'lucide-react';
import { lazy, type ComponentType, type ReactNode } from 'react';
import type { HealthResponse, ProjectKind, ProjectListItem, ViewId } from '../../../contracts/api.ts';
import { HomeView } from '../features/home/index.ts';
import { openSessionNext } from '../shared/draft.ts';
import type { Theme } from './preferences.ts';
import { pageIsStale } from './pageVersion.ts';

// Every screen but Home is its own chunk, so the first paint carries only the shell and Home; the rest are fetched once
// the page is idle, so a later visit, or a busy bridge, never leaves a screen waiting for its code.
const loaders: (() => Promise<unknown>)[] = [];
function screen<M, P>(load: () => Promise<M>, pick: (m: M) => ComponentType<P>) {
  loaders.push(load);
  return lazy(() => load().then((m) => ({ default: pick(m) })).catch(async (e: unknown) => {
    if (await pageIsStale()) { window.location.reload(); return new Promise<never>(() => undefined); }
    throw e;
  }));
}
export const preloadScreens = (): void => { for (const load of loaders) void load().catch(() => undefined); };

const WorkView = screen(() => import('../features/work/index.ts'), (m) => m.WorkView);
const SearchView = screen(() => import('../features/search/index.ts'), (m) => m.SearchView);
const MapView = screen(() => import('../features/project-map/index.ts'), (m) => m.MapView);
const PermissionsView = screen(() => import('../features/permissions/index.ts'), (m) => m.PermissionsView);
const PersonasView = screen(() => import('../features/personas/index.ts'), (m) => m.PersonasView);
const ActivityView = screen(() => import('../features/audit/index.ts'), (m) => m.ActivityView);
const ArtifactsView = screen(() => import('../features/artifacts/index.ts'), (m) => m.ArtifactsView);
const DashboardView = screen(() => import('../features/dashboard/index.ts'), (m) => m.DashboardView);
const GuideView = screen(() => import('../features/guide/index.ts'), (m) => m.GuideView);
const HarnessView = screen(() => import('../features/harness/index.ts'), (m) => m.HarnessView);
// Its own file, so the screen and the skill review it carries stay out of the first paint that the rail's badge is in.
const InboxView = screen(() => import('../features/inbox/InboxView.tsx'), (m) => m.InboxView);
const KitView = screen(() => import('../features/harness/index.ts'), (m) => m.KitView);
const KnowledgeView = screen(() => import('../features/knowledge/index.ts'), (m) => m.KnowledgeView);
const McpView = screen(() => import('../features/mcp/index.ts'), (m) => m.McpView);
const AppsView = screen(() => import('../features/connections/index.ts'), (m) => m.AppsView);
const MemoryView = screen(() => import('../features/memory/index.ts'), (m) => m.MemoryView);
const ModelsView = screen(() => import('../features/models/index.ts'), (m) => m.ModelsView);
const AgentsSection = screen(() => import('../features/agents/index.ts'), (m) => m.AgentsSection);
const PersonalView = screen(() => import('../features/personal/index.ts'), (m) => m.PersonalView);
const OverviewView = screen(() => import('../features/overview/index.ts'), (m) => m.OverviewView);
const PacksView = screen(() => import('../features/packs/index.ts'), (m) => m.PacksView);
const ProjectBrief = screen(() => import('../features/projects/index.ts'), (m) => m.ProjectBrief);
const ProjectSettings = screen(() => import('../features/projects/index.ts'), (m) => m.ProjectSettings);
const ProjectsView = screen(() => import('../features/projects/index.ts'), (m) => m.ProjectsView);
const SchedulesView = screen(() => import('../features/schedules/index.ts'), (m) => m.SchedulesView);
const SettingsView = screen(() => import('../features/settings/index.ts'), (m) => m.SettingsView);
const SessionsView = screen(() => import('../features/sessions/index.ts'), (m) => m.SessionsView);
const ProjectHome = screen(() => import('../features/project-home/index.ts'), (m) => m.ProjectHome);
const NewChat = screen(() => import('../features/sessions/index.ts'), (m) => m.NewChat);
const AllChats = screen(() => import('../features/sessions/index.ts'), (m) => m.AllChats);
const SkillsView = screen(() => import('../features/skills/index.ts'), (m) => m.SkillsView);
const WorkflowsView = screen(() => import('../features/workflows/index.ts'), (m) => m.WorkflowsView);
const TrialView = screen(() => import('../features/trial/index.ts'), (m) => m.TrialView);
// Its own file: the setup index carries only the launch check, which every first paint runs.
export const SetupView = screen(() => import('../features/setup/SetupView.tsx'), (m) => m.SetupView);

export interface ViewContext {
  path: string[];
  project: ProjectListItem | null;
  projects: ProjectListItem[] | null;
  health: HealthResponse | null;
  healthError: string | null;
  go: (view: string, projectId?: string | null) => void;
  reloadProjects: () => Promise<void>;
  reloadHealth: () => Promise<void>;
  theme: Theme;
  onTheme: (theme: Theme) => void;
}

// The rail's sections, in plain words; a project screen sits in the group of what it is about.
export const NAV_GROUPS = [
  { id: 'work', label: 'Work' },
  { id: 'agents', label: 'Agents' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'system', label: 'System' },
] as const;
export type NavGroup = (typeof NAV_GROUPS)[number]['id'];

// Project screens render keyed by the project, so nothing a screen holds survives a switch.
// kinds: the kinds of project a screen makes sense for; left out, it serves every kind.
// when: shown only for a project this holds for.
export interface ViewDef { id: ViewId; label: string; hint?: string; icon: LucideIcon; needsProject: true; kinds?: ProjectKind[]; when?: (project: ProjectListItem) => boolean; render: (ctx: ViewContext & { project: ProjectListItem }) => ReactNode }
// shown: a screen the bridge can turn off; left out, it is always there.
export interface GlobalViewDef { id: ViewId; label: string; hint?: string; icon: LucideIcon; needsProject: false; group: NavGroup; shown?: (health: HealthResponse | null) => boolean; render: (ctx: ViewContext) => ReactNode }

export const VIEWS: (ViewDef | GlobalViewDef)[] = [
  { id: 'home', label: 'ERZA', icon: MessageSquare, needsProject: false, group: 'work', render: ({ go, project, health, reloadProjects }) => <HomeView onGo={go} project={project} health={health} onChanged={reloadProjects} /> },
  { id: 'inbox', label: 'Inbox', icon: Inbox, needsProject: false, group: 'work', render: ({ go }) => <InboxView onGo={go} /> },
  { id: 'chats', label: 'Chats', hint: 'every chat, in every project', icon: SquareTerminal, needsProject: false, group: 'work', render: ({ go, health }) => <AllChats health={health} onGo={go} /> },
  { id: 'search', label: 'Search', icon: Search, needsProject: false, group: 'work', render: ({ go }) => <SearchView onGo={go} /> },
  { id: 'dashboard', label: 'Dashboard', icon: Gauge, needsProject: false, group: 'system', render: ({ go, project, projects, health }) => <DashboardView onGo={go} project={project} projects={projects} health={health} /> },
  { id: 'personal', label: 'Personal', icon: CircleUserRound, needsProject: false, group: 'work', render: ({ health, healthError, go, reloadProjects }) => <PersonalView health={health} healthError={healthError} onGo={go} onOpened={() => void reloadProjects()} /> },
  { id: 'memory', label: 'Memory', icon: Brain, needsProject: false, group: 'knowledge', render: ({ project, projects, go }) => <MemoryView project={project} projects={projects} onGo={go} /> },
  { id: 'projects', label: 'Projects', icon: FolderGit2, needsProject: false, group: 'work', render: ({ projects, project, health, reloadProjects, go }) => <ProjectsView projects={projects} current={project?.id ?? null} health={health} onChanged={reloadProjects} onOpen={(id) => go('overview', id)} onSwitch={(id) => go('projects', id)} onPersonal={() => go(PERSONAL_VIEW)} /> },
  { id: 'skills', label: 'Skills', icon: Sparkles, needsProject: false, group: 'system', render: ({ project, reloadProjects, go }) => <SkillsView project={project} onChanged={reloadProjects} onGo={go} /> },
  { id: 'packs', label: 'Packs', icon: Package, needsProject: false, group: 'system', render: () => <PacksView /> },
  { id: 'mcp', label: 'MCP', icon: Plug, needsProject: false, group: 'system', render: ({ project, projects, health, reloadProjects, go }) => <McpView project={project} projects={projects} health={health} onChanged={reloadProjects} onGo={go} /> },
  { id: 'map', label: 'Map', hint: 'you, your projects and what they share', icon: Network, needsProject: false, group: 'knowledge', render: ({ go }) => <MapView onGo={go} /> },
  { id: 'personas', label: 'Personas', icon: Users, needsProject: false, group: 'agents', render: ({ project, projects, go }) => <PersonasView project={project} projects={projects} onGo={go} /> },
  { id: 'models', label: 'Models', icon: Cpu, needsProject: false, group: 'agents', render: ({ go, path, project }) => <ModelsView tab={path[0]} onTab={(tab) => window.history.replaceState(null, '', `#/models/${project?.id ?? ''}/${tab}`)} agents={(onDownload) => <AgentsSection onGo={go} onDownload={onDownload} />} /> },
  { id: 'workflows', label: 'Workflows', icon: Workflow, needsProject: false, group: 'work', render: ({ path, project, go }) => <WorkflowsView projectId={project?.id ?? ''} workflowId={path[0] ?? null} nodeId={path[1] ?? null} onGo={go} /> },
  { id: 'apps', label: 'Apps', hint: 'your Gmail, Slack, GitHub and other accounts, for workflow steps', icon: AppWindow, needsProject: false, group: 'work', render: () => <AppsView /> },
  { id: 'schedules', label: 'Schedules', icon: CalendarClock, needsProject: false, group: 'work', render: ({ project, projects, health, go }) => <SchedulesView project={project} projects={projects} health={health} onGo={go} /> },
  { id: 'activity', label: 'Activity', icon: Activity, needsProject: false, group: 'system', render: ({ projects }) => <ActivityView projects={projects} /> },
  { id: 'settings', label: 'Settings', icon: Settings, needsProject: false, group: 'system', render: ({ health, reloadHealth, theme, onTheme }) => <SettingsView health={health} onChanged={reloadHealth} theme={theme} onTheme={onTheme} /> },
  { id: 'guide', label: 'Guide', icon: CircleHelp, needsProject: false, group: 'system', render: () => <GuideView /> },
  { id: 'trial', label: 'Field trial', icon: FlaskConical, needsProject: false, group: 'system', shown: (h) => h?.trial === true, render: ({ projects, go }) => <TrialView projects={projects} onGo={go} /> },
  {
    id: 'overview', label: 'Overview', icon: LayoutList, needsProject: true,
    render: ({ project, projects, health, healthError, go, reloadProjects }) => (
      <ProjectHome key={project.id} project={project} onGo={go}
        start={<NewChat project={project} projects={projects ?? []} health={health} healthError={healthError} onGo={(v) => go(v)} onChanged={() => void reloadProjects()} onProject={(id) => go('overview', id)}
          onStarted={(id) => { openSessionNext(project.id, id); void reloadProjects(); go('sessions'); }} />}
        details={project.kind === 'general'
          ? <ProjectBrief project={project} onNavigate={(v) => go(v)} onChanged={reloadProjects} />
          : <OverviewView projectId={project.id} onNavigate={(v) => go(v)} onChanged={reloadProjects} />} />
    ),
  },
  { id: 'sessions', label: 'Chats', icon: SquareTerminal, needsProject: true, render: ({ project, projects, health, healthError, reloadProjects, go, path }) => <SessionsView key={project.id} link={path[0]} project={project} projects={projects ?? []} health={health} healthError={healthError} onChanged={reloadProjects} onGo={(v) => go(v)} onProject={(id) => go('sessions', id)} /> },
  { id: 'permissions', label: 'Permissions', hint: 'what can stop or allow an agent here, and why', icon: ShieldCheck, needsProject: true, render: ({ project, path, reloadProjects }) => <PermissionsView key={project.id} project={project} path={path} onChanged={() => void reloadProjects()} /> },
  { id: 'project-settings', label: 'Project settings', hint: 'what this project changes, and where every other value comes from', icon: SlidersHorizontal, needsProject: true, render: ({ project, reloadProjects }) => <ProjectSettings key={project.id} project={project} onChanged={() => void reloadProjects()} /> },
  { id: 'work', label: 'Board', hint: 'what is to be done here, as cards an agent can start', icon: KanbanSquare, needsProject: true, render: ({ project, go, reloadProjects, path }) => <WorkView key={project.id} project={project} path={path} onChanged={reloadProjects} onGo={go} /> },
  { id: 'harness', label: 'Harness', hint: 'the specs, tasks, decisions and lessons agents write down here', icon: Layers, needsProject: true, kinds: ['software'], when: (p) => p.harness !== null, render: ({ project, go }) => <HarnessView key={project.id} projectId={project.id} onGo={(v) => go(v)} /> },
  // Its own screen beside Harness: Harness is the work agents record, Kit is the setup that guards that work.
  { id: 'kit', label: 'Kit', hint: 'the checks and rules that guard agent work here', icon: Boxes, needsProject: true, kinds: ['software'], render: ({ project, go, reloadProjects }) => <KitView key={project.id} project={project} onGo={(v) => go(v)} onChanged={reloadProjects} /> },
  { id: 'knowledge', label: 'Knowledge', icon: BookOpen, needsProject: true, render: ({ project, go }) => <KnowledgeView key={project.id} projectId={project.id} general={project.kind === 'general'} onGo={go} /> },
  { id: 'artifacts', label: 'Files', icon: FileText, needsProject: true, render: ({ project, go }) => <ArtifactsView key={project.id} project={project} onGo={go} /> },
];

export const serves = (view: ViewDef | GlobalViewDef, project: ProjectListItem | null): boolean =>
  !view.needsProject || !project || ((!view.kinds || view.kinds.includes(project.kind)) && (!view.when || view.when(project)));
export const switchedOn = (view: ViewDef | GlobalViewDef, health: HealthResponse | null): boolean => view.needsProject || !view.shown || view.shown(health);

// Screens that moved: an old address lands where the screen lives now.
export const MOVED: Record<string, { view: string; tab?: string }> = { tasks: { view: 'harness', tab: 'tasks' }, agents: { view: 'models' } };

export const DEFAULT_VIEW = 'home';
// Setup is a flow of its own, outside the rail and the screens' list: #/setup.
export const SETUP_VIEW = 'setup';
// The guide's address carries a page, not a project: #/guide/<page>#<heading>.
export const GUIDE_VIEW = 'guide';
// The guide page a screen's "?" opens: each screen has one under its own id; the guide itself has none.
export const helpTopic = (view: string): string | null => (view === GUIDE_VIEW ? null : view);
export const PROJECT_VIEW = 'overview';
// Where a link to a conversation of the personal space lands, since it is not one of the projects.
export const PERSONAL_VIEW = 'personal';
