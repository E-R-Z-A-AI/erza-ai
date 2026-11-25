import type { ResolvedProfile } from '../sessions/index.ts';

interface Profiles { resolve(id: string): ResolvedProfile | null; authFailure(id: string): string | undefined }

export function modelProblem(profiles: Profiles, id: string): { message: string; level: 'error' | 'warning' } | null {
  const p = profiles.resolve(id);
  if (!p) return { message: `There is no model profile "${id}".`, level: 'error' };
  if (p.refused) return { message: p.refused, level: 'error' };
  if (!p.launch?.baseUrl || !p.model) return { message: `The profile "${id}" names no API endpoint and model; a model step needs an API provider profile.`, level: 'error' };
  const failure = profiles.authFailure(id);
  return failure ? { message: `The profile "${id}": ${failure}`, level: 'warning' } : null;
}
