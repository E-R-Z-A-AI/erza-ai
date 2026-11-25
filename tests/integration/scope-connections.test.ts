import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PersonaResponse } from '../../contracts/api.ts';
import type { ConnectionsResponse } from '../../contracts/connections.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { serviceStep } from '../../server/src/features/workflows/engine/service-step.ts';
import { definition, edge } from '../support/workflow-http.ts';
import { twoProjects, type TwoProjects } from '../support/two-projects.ts';

const connect = (t: TwoProjects, id = 'c1') => t.app.services.serviceConnections.store.save({ id, service: 'gmail', name: 'Work mail', auth: 'none', settings: {}, scopes: [], createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false });
const place = (t: TwoProjects, projects: string[] | null, id = 'c1') => t.app.json(`/api/connections/${id}/projects`, { method: 'PUT', body: { projects } });
const flow = (projectId?: string): WorkflowDefinition => ({
  ...definition([{ id: 'act', type: 'service.action', config: { connection: 'c1', service: 'gmail', action: 'list-labels', output: 'out' } }], [edge('start', 'act'), edge('act', 'end')], ['out']),
  ...(projectId ? { settings: { projectId } } : {}),
});
const publish = async (t: TwoProjects, def: WorkflowDefinition) => {
  const made = await t.app.json<{ workflow: { id: string }; draft: { revision: number } }>('/api/workflows', { method: 'POST', body: { name: 'Mail flow' } });
  const id = made.body.workflow.id;
  expect((await t.app.json(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.body.draft.revision, definition: def } })).status).toBe(200);
  return { id, ...(await t.app.json<{ code?: string; error?: string }>(`/api/workflows/${id}/publish`, { method: 'POST', body: {} })) };
};

describe('app account placement', () => {
  it('lists where an account is usable, defaults to every project, and drops a removed project (AC-16)', async () => {
    const t = await twoProjects();
    connect(t);
    const projects = async () => (await t.app.json<ConnectionsResponse>('/api/connections')).body.connections.find((c) => c.id === 'c1')?.projects;
    expect(await projects()).toBeNull();
    expect((await place(t, [t.a.id, t.b.id])).status).toBe(200);
    expect(await projects()).toEqual([t.a.id, t.b.id]);
    expect((await t.app.json(`/api/projects/${t.a.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(await projects()).toEqual([t.b.id]);
  });

  it('refuses an unknown project, a session token and a phone request', async () => {
    const t = await twoProjects();
    connect(t);
    expect((await place(t, ['nope'])).status).toBe(404);
    expect((await place(t, null, 'missing')).status).toBe(404);
    const token = t.app.sessions.tokens.issue({ sessionId: 's', projectId: t.a.id });
    expect((await t.app.request('/api/connections/c1/projects', { method: 'PUT', token, body: { projects: null } })).status).toBe(403);
    expect((await t.app.request('/api/connections/c1/projects', { method: 'PUT', body: { projects: null }, headers: { 'x-forwarded-for': '100.64.0.2' } })).status).toBe(403);
  });

  it('refuses to publish a workflow bound to a project the account is not usable in (AC-19)', async () => {
    const t = await twoProjects();
    connect(t);
    await place(t, [t.b.id]);
    const refused = await publish(t, flow(t.a.id));
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('workflow-connection-placement');
    await place(t, [t.a.id]);
    expect((await publish(t, flow(t.a.id))).status).toBe(200);
  });

  it('lets a workflow with no project use only an account placed everywhere (AC-19)', async () => {
    const t = await twoProjects();
    connect(t);
    await place(t, [t.a.id]);
    expect((await publish(t, flow())).body.code).toBe('workflow-connection-placement');
    await place(t, null);
    expect((await publish(t, flow())).status).toBe(200);
  });

  it('refuses at the step as well, before any call is described (AC-19)', async () => {
    const calls: string[] = [];
    const step = serviceStep({
      calls: { describe: () => { calls.push('described'); throw new Error('should not be reached'); }, execute: async () => { throw new Error('should not be reached'); } },
      policy: async () => { throw new Error('should not be reached'); },
      placed: (id, projectId) => (projectId === 'A' ? null : `not usable for ${id} in ${projectId}`),
    });
    const req = { connectionId: 'c1', service: 'gmail', action: 'x', input: {}, projectId: 'B', workflowId: 'w' } as unknown as Parameters<typeof step>[0];
    await expect(step(req)).rejects.toThrow('not usable for c1 in B');
    expect(calls).toEqual([]);
  });

  it('fails closed on an unreadable placement file (AC-23)', async () => {
    const { tempDir } = await import('../support/fixture.ts');
    const dir = tempDir('data');
    fs.writeFileSync(path.join(dir, 'connection-projects.json'), '[ not json');
    const t = await twoProjects({}, dir);
    connect(t);
    const placements = t.app.services.serviceConnections.placements;
    expect(placements.placed('c1', t.a.id)).toBe(false);
    expect(placements.placed('c1', null)).toBe(false);
    expect(fs.readdirSync(dir).some((f) => f.startsWith('connection-projects.json.unreadable'))).toBe(true);
    expect((await t.app.json<ConnectionsResponse>('/api/connections')).body.placementsUnread).toBe(true);
    await place(t, null);
    expect(placements.placed('c1', t.a.id)).toBe(true);
  });

  it('leaves personas.json and connections.json byte-identical while placing (AC-22)', async () => {
    const t = await twoProjects();
    connect(t);
    const made = await t.app.json<PersonaResponse>('/api/personas', { method: 'POST', body: { name: 'Reviewer', instructions: 'x', profileId: 'claude', denies: [] } });
    const hash = (f: string) => createHash('sha256').update(fs.readFileSync(path.join(t.app.config.dataDir, f))).digest('hex');
    const before = [hash('personas.json'), hash('connections.json')];
    await place(t, [t.a.id]);
    await t.app.json(`/api/personas/${made.body.persona.id}/placement`, { method: 'PUT', body: { projects: [t.a.id] } });
    expect([hash('personas.json'), hash('connections.json')]).toEqual(before);
    fs.rmSync(path.join(t.app.config.dataDir, 'connection-projects.json'));
    fs.rmSync(path.join(t.app.config.dataDir, 'persona-projects.json'));
  });
});
