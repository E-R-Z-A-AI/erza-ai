import type { ProjectScope, ScopedValue } from '../../../../contracts/api.ts';

export type ScopeReader = (projectId: string) => ScopedValue[] | Promise<ScopedValue[]>;

// One reader per feature that holds a project value, handed in by the composition root; a failing reader is named, never shown as a default.
export function scopeView(readers: Record<string, ScopeReader>): (projectId: string) => Promise<ProjectScope> {
  return async (projectId) => {
    const done = await Promise.all(Object.entries(readers).map(async ([name, read]) => {
      try { return { name, values: await read(projectId) }; } catch { return { name, values: null }; }
    }));
    return { projectId, values: done.flatMap((d) => d.values ?? []), unread: done.filter((d) => d.values === null).map((d) => d.name) };
  };
}
