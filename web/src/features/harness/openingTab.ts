export type Tab = 'specs' | 'tasks' | 'decisions' | 'handoffs' | 'lessons' | 'more';

export const TABS: Tab[] = ['specs', 'tasks', 'decisions', 'handoffs', 'lessons', 'more'];

// The tab named in the address, else the last one used here, else the first with anything in it once the counts are in.
export function openingTab(asked: Tab | null, remembered: Tab | null, counts: Record<Tab, number | undefined>): Tab | null {
  if (asked) return asked;
  if (remembered) return remembered;
  if (TABS.some((t) => counts[t] === undefined)) return null;
  return TABS.find((t) => (counts[t] ?? 0) > 0) ?? TABS[0];
}

const keyOf = (projectId: string) => `acc-harness-tab:${projectId}`;
export const readTab = (projectId: string): Tab | null => {
  try { const t = localStorage.getItem(keyOf(projectId)); return TABS.includes(t as Tab) ? (t as Tab) : null; } catch { return null; }
};
export const keepTab = (projectId: string, tab: Tab): void => { try { localStorage.setItem(keyOf(projectId), tab); } catch { /* not kept */ } };
