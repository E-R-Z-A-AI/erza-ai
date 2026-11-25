import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { InboxResponse } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { liveEvent } from '../../server/src/features/events/live.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { tempDir } from '../support/fixture.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { publishOk } from '../support/workflow-manifest.ts';

const def = (message: string): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'tell', type: 'notify', config: { title: 'Nightly review', message: { lang: 'cel', src: `"${message}"` } } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'tell', toPort: 'in' }, { from: 'tell', fromPort: 'next', to: 'end', toPort: 'in' }],
});

async function runNotify(app: TestApp, message: string, projectId?: string): Promise<void> {
  const created = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Nightly' } })).body;
  await app.json(`/api/workflows/${created.workflow.id}/draft`, { method: 'PUT', body: { revision: created.draft.revision, definition: def(message) } });
  expect((await publishOk(app, created.workflow.id)).status).toBe(200);
  const { runId } = (await app.json<{ runId: string }>(`/api/workflows/${created.workflow.id}/runs`, { method: 'POST', body: projectId ? { projectId } : {} })).body;
  await waitFor(async () => ['finished', 'failed'].includes((await app.json<{ run: RunState }>(`/api/workflow-runs/${runId}`)).body.run.status), 30_000);
  const run = (await app.json<{ run: RunState }>(`/api/workflow-runs/${runId}`)).body.run;
  expect(run.failure).toBeNull();
  expect(run.status).toBe('finished');
}

describe('the notify step', () => {
  const open: TestApp[] = [];
  let server: http.Server | null = null;
  afterEach(async () => {
    await Promise.all(open.splice(0).map((a) => a.services.databases.close()));
    await new Promise((r) => (server ? server.close(r) : r(null)));
    server = null;
  });
  const inbox = async (app: TestApp) => (await app.json<InboxResponse>('/api/inbox')).body;

  it('with no address set leaves a dismissible note in the Inbox and announces it live', async () => {
    const app = makeApp();
    open.push(app);
    const live: string[] = [];
    app.services.events.on((e) => { const l = liveEvent(e); if (l) live.push(l.name); });
    await runNotify(app, 'all green');
    expect(live).toContain('inbox-changed');

    const note = (await inbox(app)).items.find((i) => i.kind === 'note')!;
    expect(note).toMatchObject({ title: 'Nightly review', detail: 'all green', tone: 'neutral', action: null, dismiss: { path: '/api/inbox/dismiss' } });
    expect((await inbox(app)).counts.note).toBe(1);

    const settled = await app.json<InboxResponse>(note.dismiss!.path, { method: 'POST', body: note.dismiss!.body });
    expect(settled.status).toBe(200);
    expect(settled.body.items.some((i) => i.kind === 'note')).toBe(false);
  }, 60_000);

  it('a run in a project leaves a note that carries the project', async () => {
    const app = makeApp();
    open.push(app);
    const project = app.registry.add(tempDir('notify-project'));
    await runNotify(app, 'from the project', project.id);
    await runNotify(app, 'no project');
    const notes = (await inbox(app)).items.filter((i) => i.kind === 'note');
    expect(notes.find((n) => n.detail === 'from the project')).toMatchObject({ projectId: project.id, projectName: project.name, open: { projectId: project.id } });
    expect(notes.find((n) => n.detail === 'no project')).toMatchObject({ projectId: null, projectName: null });
  }, 90_000);

  it('keeps only the newest notes up to the cap and cuts a long message', async () => {
    const app = makeApp({ ACC_INBOX_NOTES_MAX: '2', ACC_INBOX_NOTE_CHARS: '10' });
    open.push(app);
    for (const m of ['first note', 'second note', 'third note that is long']) await runNotify(app, m);
    const notes = (await inbox(app)).items.filter((i) => i.kind === 'note');
    expect(notes.map((n) => n.detail).sort()).toEqual(['second not...', 'third note...']);
  }, 90_000);

  it('with an address set posts there and leaves nothing in the Inbox', async () => {
    const posts: string[] = [];
    server = http.createServer((req, res) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { posts.push(raw); res.end('ok'); }); });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const app = makeApp({ ACC_NOTIFY_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/topic`, ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1' });
    open.push(app);
    await runNotify(app, 'sent out');
    expect(posts).toEqual(['sent out']);
    expect((await inbox(app)).items.some((i) => i.kind === 'note')).toBe(false);
  }, 60_000);
});
