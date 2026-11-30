import type { HealthResponse, ProjectListItem } from '../../../contracts/api.ts';
import { planGlobal, planProject } from './navPlan.ts';
import { NAV_GROUPS, serves, switchedOn, VIEWS, type GlobalViewDef, type NavGroup, type ViewDef } from './views.tsx';

type AnyView = ViewDef | GlobalViewDef;

// Search and Settings have their own places, and Personal is the first row of Projects.
const OFF_LIST = ['search', 'settings', 'personal'];

export const settingsView = VIEWS.find((v) => v.id === 'settings')!;

const pick = <V extends AnyView>(views: V[], ids: string[]): V[] => ids.map((id) => views.find((v) => v.id === id)!);

export function railScreens(health: HealthResponse | null, developer: boolean, view: string): { primary: AnyView[]; groups: { id: NavGroup; label: string; views: AnyView[] }[]; more: AnyView[] } {
  const listed = VIEWS.filter((v): v is GlobalViewDef => !v.needsProject && !OFF_LIST.includes(v.id) && switchedOn(v, health));
  const plan = planGlobal(listed.map((v) => v.id), developer, view);
  const main = pick(listed, plan.main);
  const groups = NAV_GROUPS.map((g) => ({ ...g, views: main.filter((v) => v.group === g.id) })).filter((g) => g.views.length > 0);
  return { primary: pick(listed, plan.primary), groups, more: pick(listed, plan.more) };
}

export function projectScreens(project: ProjectListItem | null, developer: boolean, view: string): { main: ViewDef[]; more: ViewDef[] } {
  if (!project) return { main: [], more: [] };
  const served = VIEWS.filter((v): v is ViewDef => v.needsProject && serves(v, project));
  const plan = planProject(served.map((v) => v.id), developer, view);
  return { main: pick(served, plan.main), more: pick(served, plan.more) };
}
