import type { Schedule } from '../../../../contracts/api.ts';

// What a passed manual run vouches for; a change to any of it needs a new one.
export function trustKey(s: Pick<Schedule, 'projectId' | 'providerId' | 'mode' | 'prompt' | 'connections' | 'job' | 'executor'>): string {
  const key: unknown[] = [s.projectId, s.providerId, s.mode, s.prompt, [...s.connections].sort()];
  if (s.executor === 'auto-model') key.push('auto-model');
  return JSON.stringify(s.job ? [...key, s.job] : key);
}

export const NEEDS_TRUST = 'Run it once with Run now and let it pass before it runs on its own.';
