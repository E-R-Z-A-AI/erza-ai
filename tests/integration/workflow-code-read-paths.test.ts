import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const flow = (readPaths: string[], projectId?: string): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: {}, reducer: 'last' } }, entry: 'start',
  ...(projectId ? { settings: { projectId } } : {}),
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'c', type: 'code.run', config: { language: 'javascript', code: 'return 1;', minLevel: 2, output: 'out', readPaths } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'c', toPort: 'in' }, { from: 'c', fromPort: 'next', to: 'end', toPort: 'in' }],
});

const open: TestApp[] = [];
const saved = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA };
afterEach(async () => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await Promise.all(open.splice(0).map((a) => a.services.databases.close()));
});

async function publish(app: TestApp, def: WorkflowDefinition) {
  const created = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Reads' } })).body;
  await app.json(`/api/workflows/${created.workflow.id}/draft`, { method: 'PUT', body: { revision: created.draft.revision, definition: def } });
  return app.json<{ error: string; issues?: { message: string }[] }>(`/api/workflows/${created.workflow.id}/publish`, { method: 'POST' });
}

describe('a code step\'s read paths when the workflow is published', () => {
  it('refuses the home folder, with the same message a run gives', async () => {
    const app = makeApp();
    open.push(app);
    const refused = await publish(app, flow([os.homedir()]));
    expect(refused.status).toBe(409);
    expect(refused.body.issues?.[0]?.message).toMatch(/home folder or a drive root.*This step may read folders inside this project or ones you added/);
  });

  it('refuses a folder outside the workflow\'s project, and publishes one inside it', async () => {
    // The temp folder lives under the app-data root, which is always denied; point that root elsewhere for this test.
    process.env.APPDATA = process.env.LOCALAPPDATA = tempDir('code-read-appdata');
    const app = makeApp();
    open.push(app);
    const repo = tempDir('code-read-project');
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: repo } })).body.project;
    expect((await publish(app, flow([tempDir('code-read-outside')], project.id))).body.issues?.[0]?.message).toMatch(/outside this project/);
    expect((await publish(app, flow([path.join(repo)], project.id))).status).toBe(200);
  });
});
