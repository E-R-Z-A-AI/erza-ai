import type { HealthResponse, ProjectListItem } from '../../../contracts/api.ts';
import { NAV_GROUPS, serves, switchedOn, VIEWS, type GlobalViewDef, type NavGroup, type ViewDef } from './views.tsx';

type AnyView = ViewDef | GlobalViewDef;

// Search and Settings have their own places, the project's screens their own block, and Personal is the first row of Projects.
const ORDER = ['home', 'inbox', 'projects', 'workflows', 'apps', 'schedules', 'personas', 'models', 'memory', 'map', 'dashboard', 'activity', 'skills', 'packs', 'mcp', 'guide', 'trial'];
const PROJECT_ORDER = ['overview', 'sessions', 'work', 'knowledge', 'artifacts', 'permissions', 'project-settings', 'harness', 'kit'];
const OFF_LIST = ['search', 'settings', 'personal'];
// Advanced screens wait behind More; their addresses, Search and Ctrl K still reach them.
const MORE = ['schedules', 'apps', 'skills', 'packs', 'mcp', 'map', 'dashboard', 'activity'];

export const settingsView = VIEWS.find((v) => v.id === 'settings')!;

const byOrder = (a: AnyView, b: AnyView) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id);
const listed = (health: HealthResponse | null) => VIEWS.filter((v) => !v.needsProject && !OFF_LIST.includes(v.id) && switchedOn(v, health));

export function railGroups(health: HealthResponse | null): { id: NavGroup; label: string; views: AnyView[] }[] {
  const shown = listed(health).filter((v) => !MORE.includes(v.id));
  return NAV_GROUPS.map((g) => ({ ...g, views: shown.filter((v) => !v.needsProject && v.group === g.id).sort(byOrder) }));
}

export const railMore = (health: HealthResponse | null): AnyView[] => listed(health).filter((v) => MORE.includes(v.id)).sort(byOrder);

export function projectScreens(project: ProjectListItem | null): ViewDef[] {
  if (!project) return [];
  return VIEWS.filter((v): v is ViewDef => v.needsProject && serves(v, project)).sort((a, b) => PROJECT_ORDER.indexOf(a.id) - PROJECT_ORDER.indexOf(b.id));
}
