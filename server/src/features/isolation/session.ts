import type { ProviderDescriptor } from '../../../../contracts/api.ts';
import type { ProjectRecord } from '../projects/index.ts';
import type { SessionChoice, SessionExtras } from '../sessions/index.ts';
import type { Isolation } from './isolation.ts';

type Extras = (project: ProjectRecord, provider: ProviderDescriptor | null, choice?: SessionChoice) => Promise<SessionExtras>;

export function withIsolation(isolation: Isolation, extras: Extras): Extras {
  return async (project, provider, choice = {}) => {
    if (!choice.isolate) return extras(project, provider, choice);
    const copy = await isolation.prepare(project, choice.isolate.name, choice.isolate.branch ? { branch: choice.isolate.branch, from: choice.isolate.from ?? null } : undefined, choice.isolate.include === true);
    const release = () => isolation.release(copy.sessionId);
    try { return { ...(await extras(project, provider, choice)), id: copy.sessionId, cwd: copy.cwd, release }; }
    catch (error) { await release(); throw error; }
  };
}
