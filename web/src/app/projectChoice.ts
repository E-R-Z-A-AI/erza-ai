import type { ProjectListItem } from '../../../contracts/api.ts';
import { PROJECT_VIEW, serves, VIEWS } from './views.tsx';

export const PROJECT_KEY = 'acc-project';
export const NO_PROJECT = 'none';

// A screen this project lacks, or one with no project to show, lands on the overview, or Home with no project.
export function switchTarget(view: string, next: ProjectListItem | null): string {
  const current = VIEWS.find((v) => v.id === view);
  if (!current?.needsProject) return view;
  return next && serves(current, next) ? view : next ? PROJECT_VIEW : 'home';
}

// A repository inside another registered project names its parent, so two folders called Backend are told apart.
const folderOf = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase() + '/';
export function parentName(p: ProjectListItem, all: ProjectListItem[]): string | null {
  const mine = folderOf(p.path.replace(/\\/g, '/'));
  const parent = all.filter((o) => o.id !== p.id && mine.startsWith(folderOf(o.path.replace(/\\/g, '/')))).sort((a, b) => b.path.length - a.path.length)[0];
  return parent?.name ?? null;
}

export const branchOf = (p: ProjectListItem): string => (p.kind === 'general' ? 'General project' : p.git?.branch ? `Branch ${p.git.branch}` : 'Not a git repository');
