import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BoardCard, Project, SchedulesResponse } from '../../contracts/api.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { dynamicWorld, edge, flowDef, set, state, type DynamicWorld } from '../support/dynamic-world.ts';
import { tempDir } from '../support/fixture.ts';
import { optInTriggers } from '../support/triggers.ts';
import { draftOf, publish, publishApproved, quietDefinition } from '../support/workflow-manifest.ts';

const HOST = 'mybox.tail1234.ts.net';
const ALICE = 'alice@example.com';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const worlds: DynamicWorld[] = [];
const apps: TestApp[] = [];
afterEach(async () => { apps.splice(0).forEach((a) => a.services.schedules.stop()); await Promise.all(worlds.splice(0).map((w) => w.close())); });

const fileFlow = (batch: boolean) => ({ ...flowDef([set('s', 'n', '"ran"')], [edge('start', 's'), edge('s', 'end')], state('n'), { type: 'trigger.file', config: { projectId: 'proj', folder: 'specs', ...(batch ? { batch: true } : {}) } }), settings: { singleRun: true } });

async function filesWorld() {
  const w = await dynamicWorld(undefined, { fileBatchMs: 300 });
  worlds.push(w);
  const root = tempDir('change-abuse');
  mkdirSync(path.join(root, 'specs'), { recursive: true });
  w.files.root = root;
  return { w, write: (name: string) => writeFileSync(path.join(root, 'specs', name), name) };
}

const app = () => { const a = makeApp({ ACC_SCHEDULE_EVENT_DEBOUNCE_MS: '80', ACC_REMOTE_HOSTS: HOST, ACC_REMOTE_USERS: ALICE, ACC_REMOTE_FULL: '1' }); apps.push(a); return a; };
const projectOf = async (a: TestApp) => (await a.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Changes' } })).body.project;

describe('runs started by board and file changes need the project opt-in', () => {
  it('with the opt-in off, a file change starts nothing and the folder is not watched', async () => {
    const { w, write } = await filesWorld();
    w.files.refused = 'Runs started by board and file changes are off in this project.';
    const id = w.publish(fileFlow(false), 'single');
    w.triggers.start();
    await sleep(300);
    write('a.md');
    await sleep(800);
    expect(await w.runsOf(id)).toHaveLength(0);
    expect(w.warnings.filter((l) => l.includes('is not watched'))).toHaveLength(1);
  }, 30_000);

  it('switching it off drops a pending batch', async () => {
    const { w, write } = await filesWorld();
    const id = w.publish(fileFlow(true), 'batch');
    w.triggers.start();
    await sleep(300);
    write('a.md');
    await sleep(150);
    w.files.refused = 'switched off';
    await sleep(900);
    expect(await w.runsOf(id)).toHaveLength(0);
  }, 30_000);

  it("with the opt-in off, a person's card move starts nothing, and a file trigger is refused at publish", async () => {
    const a = app();
    const project = await projectOf(a);
    const def = quietDefinition();
    const fileDef: WorkflowDefinition = { ...def, entry: 'start', nodes: [{ id: 'start', type: 'trigger.file', config: { projectId: project.id } }, ...def.nodes.filter((n) => n.id !== def.entry)], edges: [{ from: 'start', fromPort: 'next', to: def.nodes.find((n) => n.id !== def.entry)!.id, toPort: 'in' }], settings: { singleRun: true } };
    const refused = await publish(a, await draftOf(a, fileDef, 'Files'));
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('board and file changes are off in this project');

    const wid = await draftOf(a, { ...def, settings: { projectId: project.id, singleRun: true } }, 'Card loop');
    await publishApproved(a, wid);
    const made = (await a.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: project.id, title: 'On cards', job: 'workflow', workflowId: wid, event: { name: 'board-card-changed', status: 'todo' } } })).body.schedules.at(-1)!;
    a.services.schedules.store.update(made.id, { trust: { at: new Date().toISOString(), sessionId: 'manual-run' } });
    expect((await a.json(`/api/schedules/${made.id}`, { method: 'PATCH', body: { enabled: true } })).status).toBe(409);

    await optInTriggers(a, project.id, { changes: true });
    expect((await a.json(`/api/schedules/${made.id}`, { method: 'PATCH', body: { enabled: true } })).status).toBe(200);
    expect((await a.json(`/api/projects/${project.id}`, { method: 'PATCH', body: { triggers: { changes: false } } })).status).toBe(200);
    a.services.schedules.start(scheduleEnv(a.services));
    const before = (await a.services.workflowRuns.service.list(PERSONAL_SCOPE, 100)).filter((r) => r.workflowId === wid).length;
    await a.json<{ card: BoardCard }>(`/api/projects/${project.id}/board/cards`, { method: 'POST', body: { title: 'One', status: 'todo' } });
    await sleep(400);
    expect((await a.services.workflowRuns.service.list(PERSONAL_SCOPE, 100)).filter((r) => r.workflowId === wid)).toHaveLength(before);
    expect(a.services.schedules.store.require(made.id).runs[0]).toMatchObject({ outcome: 'skipped-off' });
  }, 60_000);

  it('PATCH triggers.changes is refused from a remote host, the token file or an agent, and without the confirm', async () => {
    const a = app();
    const { id } = await projectOf(a);
    const body = { triggers: { changes: true }, confirmDangerous: true };
    expect((await a.request(`/api/projects/${id}`, { method: 'PATCH', body, token: a.token })).status).toBe(403);
    expect((await a.request(`/api/projects/${id}`, { method: 'PATCH', body, headers: { host: HOST, [TAILSCALE_LOGIN_HEADER]: ALICE } })).status).toBe(403);
    expect((await a.request(`/api/projects/${id}`, { method: 'PATCH', body, token: a.sessions.tokens.issue({ sessionId: 's-agent', projectId: id }) })).status).toBe(403);
    expect((await a.json(`/api/projects/${id}`, { method: 'PATCH', body: { triggers: { changes: true } } })).status).toBe(409);
    expect(a.registry.get(id)?.triggers?.changes).toBeUndefined();
    await optInTriggers(a, id, { changes: true });
    expect(a.services.audit.snapshot({}).rows.find((r) => r.action === 'project triggers changed')?.detail).toContain('runs started by board and file changes on');
  });
});
