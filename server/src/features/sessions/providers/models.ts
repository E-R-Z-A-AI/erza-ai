import type { ModelList } from './types.ts';

// The runtime could not list its models: the configured ids stand in, and the reason is kept to show beside them.
export function configuredModels(ids: string[] | undefined, error: unknown, setting: string): ModelList {
  const why = error instanceof Error ? error.message : String(error);
  return {
    models: (ids ?? []).map((id) => ({ id, label: id, description: `From ${setting}.` })),
    problem: `The runtime did not list its models (${why})${ids?.length ? `; using ${setting}` : `; set ${setting} to offer some`}.`,
  };
}
