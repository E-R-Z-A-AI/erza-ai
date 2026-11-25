import type { AppEvent } from '../events/index.ts';
import { detectHarness } from './workflow.ts';

interface Deps {
  debounceMs: number;
  on: (listener: (e: AppEvent) => void) => () => void;
  project: (id: string) => { id: string; path: string } | undefined;
  read: (projectId: string, path: string) => void;
}

export function watchReportRefresh({ debounceMs, on, project, read }: Deps): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const fire = (id: string) => {
    timers.delete(id);
    const p = project(id);
    if (p && detectHarness(p.path).layout !== 'none') read(p.id, p.path);
  };
  const off = on((e) => {
    if (e.name !== 'session-settled' || timers.has(e.projectId)) return;
    timers.set(e.projectId, setTimeout(() => fire(e.projectId), debounceMs));
  });
  return () => { off(); for (const t of timers.values()) clearTimeout(t); timers.clear(); };
}
