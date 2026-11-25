import type { TestApp } from './app.ts';

// A project that lists the loopback fixtures it may reach; a workflow run reaches a private host only from a project that names it.
const made = new WeakMap<TestApp, Promise<string>>();
export const loopbackProject = (app: TestApp): Promise<string> => {
  if (!made.has(app)) made.set(app, create(app));
  return made.get(app)!;
};

async function create(app: TestApp): Promise<string> {
  const created = await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Loopback' } });
  const id = created.body.project.id;
  await app.json(`/api/projects/${id}`, { method: 'PATCH', body: { privateHosts: ['127.0.0.1', 'localhost'] } });
  return id;
}

import type { ServerProcess } from './server-process.ts';

const served = new WeakMap<ServerProcess, Promise<string>>();
export function loopbackProjectOn(s: ServerProcess): Promise<string> {
  if (!served.has(s)) {
    served.set(s, (async () => {
      const id = (await s.api('/api/projects', { method: 'POST', body: { name: 'Loopback' } })).body.project.id as string;
      await s.api(`/api/projects/${id}`, { method: 'PATCH', body: { privateHosts: ['127.0.0.1', 'localhost'] } });
      return id;
    })());
  }
  return served.get(s)!;
}
