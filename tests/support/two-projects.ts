import type { MemoryResponse, Project } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { makeApp, type TestApp } from './app.ts';
import { plainRepo } from './fixture.ts';

export const MARKER_A = 'MARKER_A';
export const MARKER_B = 'MARKER_B';
export const MARKER_EVERY = 'MARKER_EVERY';

export interface TwoProjects { app: TestApp; a: Project; b: Project; extras(projectId: string): Promise<string> }

const register = async (app: TestApp, name: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: plainRepo('two', name) } })).body.project;

// Projects A and B, each holding a marked item of every kind that exists, so a test can search any output for the other's marker.
export async function twoProjects(env: Record<string, string> = {}, dataDir?: string): Promise<TwoProjects> {
  const app = makeApp(env, undefined, dataDir);
  const a = await register(app, 'alpha');
  const b = await register(app, 'beta');
  const memory = (text: string, projectId: string | null) => app.json<MemoryResponse>('/api/memory/entries', { method: 'POST', body: { text, kind: 'fact', projectId } });
  await memory(`${MARKER_A} remembered rule`, a.id);
  await memory(`${MARKER_B} remembered rule`, b.id);
  await memory(`${MARKER_EVERY} remembered rule`, null);
  await app.services.policies.put('project', a.id, { allowedModels: [`${MARKER_A}-model`] }, { id: 'owner', kind: 'person', instance: 'local' });
  await app.services.policies.put('project', b.id, { allowedModels: [`${MARKER_B}-model`] }, { id: 'owner', kind: 'person', instance: 'local' });
  const descriptor = app.sessions.adapters().find((x) => x.descriptor.capabilities.mcp)?.descriptor ?? null;
  const extras = async (projectId: string) => JSON.stringify(await scheduleEnv(app.services).extras(app.registry.get(projectId)!, descriptor, { prompt: 'remembered rule' }));
  return { app, a, b, extras };
}
