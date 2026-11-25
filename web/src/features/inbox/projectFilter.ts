import type { InboxItem } from '../../../../contracts/api.ts';

export const NO_PROJECT = '__none__';
const KEY = 'acc-inbox-project';

export interface ProjectChoice { value: string; label: string; count: number }

export function projectChoices(items: InboxItem[]): ProjectChoice[] {
  const by = new Map<string, ProjectChoice>();
  for (const i of items) {
    const value = i.projectId ?? NO_PROJECT;
    const row = by.get(value) ?? { value, label: i.projectId ? (i.projectName ?? i.projectId) : 'No project', count: 0 };
    row.count++;
    by.set(value, row);
  }
  return [...by.values()].sort((a, b) => (a.value === NO_PROJECT ? 1 : b.value === NO_PROJECT ? -1 : a.label.localeCompare(b.label)));
}

export const inProject = (items: InboxItem[], project: string | null): InboxItem[] => (project ? items.filter((i) => (i.projectId ?? NO_PROJECT) === project) : items);

export const readProject = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const keepProject = (value: string | null) => { try { if (value) localStorage.setItem(KEY, value); else localStorage.removeItem(KEY); } catch { /* not kept */ } };
