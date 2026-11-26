import { describe, expect, it } from 'vitest';
import type { ExportSummary, WorkflowDefinition, WorkflowImportResponse, WorkflowResponse, WorkflowRunsResponse, WorkflowSummary, WorkflowTemplatesResponse } from '../../contracts/workflows.ts';
import { readZip, writeZip } from '../../server/src/features/export/zip.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { celLanguage, signWebhook, template, templates, validateWorkflow } from '../../server/src/features/workflows/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { publishViaStore } from '../support/workflow-manifest.ts';
import { publishOk } from '../support/workflow-manifest.ts';
import { optInTriggers } from '../support/triggers.ts';

const str = { type: 'string' };
const ex = (src: string) => ({ lang: 'cel' as const, src });
const ZIP = { 'content-type': 'application/zip' };

const HTTP_FLOW: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { posted: { schema: str, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'post', type: 'http.request', config: { method: 'POST', url: 'https://hooks.example.com/in', headers: { Authorization: 'Bearer {{secret.HOOK_KEY}}' }, body: ex('"hi"'), output: 'posted' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [{ from: 'start', fromPort: 'next', to: 'post', toPort: 'in' }, { from: 'post', fromPort: 'next', to: 'end', toPort: 'in' }],
};
const HOOK_FLOW: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.webhook', config: { secret: 'HOOK_SIGN' } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'end', toPort: 'in' }],
};

async function publish(app: TestApp, name: string, definition?: WorkflowDefinition): Promise<string> {
  const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name } })).body;
  const id = made.workflow.id;
  if (definition) expect((await app.json(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition } })).status).toBe(200);
  expect((await publishOk(app, id)).status).toBe(200);
  return id;
}
const summaryOf = async (app: TestApp, id: string) => (await app.json<{ workflow: WorkflowSummary }>(`/api/workflows/${id}`)).body.workflow;
const zipOf = async (app: TestApp, id: string) => Buffer.from(await (await app.request(`/api/workflows/${id}/export.zip`)).arrayBuffer());
const importZip = async (app: TestApp, zip: Buffer, name = 'Zipped') => {
  const r = await app.request(`/api/workflow-imports?name=${name}`, { method: 'POST', headers: ZIP, body: new Uint8Array(zip) });
  return { status: r.status, body: (await r.json()) as WorkflowImportResponse & { error?: string } };
};

describe('export as a download and import from a zip', () => {
  it('summarises the bundle, downloads it as a zip, and never includes pinned data', async () => {
    const app = makeApp({ ACC_WORKFLOW_EXPORT_DIR: tempDir('p1-exports') });
    const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Posting' } })).body;
    await app.json(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: HTTP_FLOW } });
    await publishViaStore(app.services.workflows, made.workflow.id, 'person:owner');
    const id = made.workflow.id;

    const sumRes = await app.json<{ summary: ExportSummary }>(`/api/workflows/${id}/export-summary`); const sum = sumRes.body.summary;
    expect(sum).toMatchObject({
      version: { number: 1, published: true }, steps: [{ id: 'start', type: 'trigger.manual' }, { id: 'post', type: 'http.request' }, { id: 'end', type: 'flow.end' }],
      secrets: [{ name: 'HOOK_KEY', usedBy: ['post'] }], env: [], hosts: ['hooks.example.com'], evals: { included: false, cases: 0 },
    });
    expect(sum.notIncluded.join(' ')).toContain('pinned');

    const res = await app.request(`/api/workflows/${id}/export.zip`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toContain('workflow-v1.zip');
    const files = readZip(Buffer.from(await res.arrayBuffer()), { files: 500, unpackedBytes: 50_000_000, fileBytes: 5_000_000 });
    expect(files.names).toEqual(expect.arrayContaining(['workflow.json', 'env.schema.json', 'evals/dataset.json', 'runner/package.json']));
    for (const name of files.names.filter((n) => !n.startsWith('runner/'))) expect(files.read(name)!.toString('utf8')).not.toMatch(/"pins?"/);
    expect(JSON.parse(files.read('workflow.json')!.toString('utf8'))).not.toHaveProperty('pins');

    const posted = (await app.json<{ summary: ExportSummary }>(`/api/workflows/${id}/export`, { method: 'POST', body: {} }));
    expect(posted.status).toBe(201);
    expect(posted.body.summary.secrets).toEqual(sum.secrets);
    expect((await app.json(`/api/workflows/${id}/export.zip?versionId=nope`)).status).toBe(404);
    expect((await app.json('/api/workflows/missing/export-summary')).status).toBe(404);
    expect((await app.json(`/api/workflows/${id}/export-summary?versionId=`)).status).toBe(200);
  });

  it('a preview answers a refused export as data, while the export itself is still refused', async () => {
    const app = makeApp({ ACC_WORKFLOW_EXPORT_DIR: tempDir('p1-exports') });
    const id = await publish(app, 'Expecting', { ...HTTP_FLOW, nodes: HTTP_FLOW.nodes.map((n) => (n.id === 'post' ? { ...n, expects: { state: ['posted'] } } : n)) });
    const preview = await app.json<{ summary: ExportSummary | null; refused: string | null }>(`/api/workflows/${id}/export-preview`, { method: 'POST', body: {} });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ summary: null, refused: expect.stringContaining('Step "post" has an expectation') });
    const exported = await app.json<{ error: string }>(`/api/workflows/${id}/export`, { method: 'POST', body: {} });
    expect(exported.status).toBe(422);
    expect((await app.json(`/api/workflows/${id}/export-preview`, { method: 'POST', body: { versionId: 'nope' } })).status).toBe(404);
  });

  it('an imported zip always lands as a draft: nothing is published, live or runnable', async () => {
    const app = makeApp({ ACC_WORKFLOW_EXPORT_DIR: tempDir('p1-exports') });
    const id = await publish(app, 'Source', HTTP_FLOW);
    const zip = await zipOf(app, id);

    const imported = await importZip(app, zip);
    expect(imported.status).toBe(201);
    expect(imported.body.draft).toBe(true);
    expect(imported.body.created.map((c) => c.kind).sort()).toEqual(['workflow', 'workflow-draft']);
    const copy = await summaryOf(app, imported.body.workflowId);
    expect(copy).toMatchObject({ name: 'Zipped', publishedVersionId: null });
    expect((await app.json<{ versions: unknown[] }>(`/api/workflows/${copy.id}/versions`)).body.versions).toEqual([]);
    expect((await app.json(`/api/workflows/${copy.id}/runs`, { method: 'POST', body: {} })).status).toBe(409);
    expect((await app.json(`/api/workflows/${copy.id}/activate`, { method: 'POST' })).status).toBe(409);
    expect((await app.json<WorkflowResponse>(`/api/workflows/${copy.id}`)).body.draft.definition).toEqual(HTTP_FLOW);

    const viaFolder = (await app.json<{ path: string }>(`/api/workflows/${id}/export`, { method: 'POST', body: {} })).body.path;
    const folder = (await app.json<WorkflowImportResponse>('/api/workflow-imports', { method: 'POST', body: { path: viaFolder, name: 'Folder copy' } })).body;
    expect((await summaryOf(app, folder.workflowId)).publishedVersionId).toBeNull();

    expect((await app.json(`/api/workflow-imports/${imported.body.importId}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.json(`/api/workflows/${copy.id}`)).status).toBe(404);
  });

  it('refuses a zip that would write outside its folder, a link, a bomb, too many files, and one that is too big', async () => {
    const app = makeApp({ ACC_WORKFLOW_EXPORT_DIR: tempDir('p1-exports'), ACC_WORKFLOW_IMPORT_ZIP_FILES: '5', ACC_WORKFLOW_IMPORT_ZIP_BYTES: '20000', ACC_WORKFLOW_IMPORT_UNPACKED_BYTES: '100000' });
    const id = await publish(app, 'Source', HTTP_FLOW);
    const folder = (await app.json<{ path: string }>(`/api/workflows/${id}/export`, { method: 'POST', body: {} })).body.path;
    const workflowJson = (await import('node:fs')).readFileSync(`${folder}/workflow.json`);
    const withExtra = (name: string) => writeZip(new Map<string, string | Buffer>([['workflow.json', workflowJson], [name, 'x']]));

    for (const evil of ['../evil.json', 'a/../../evil.json', '/etc/passwd', 'C:/evil.json', 'a\\..\\evil.json']) {
      const r = await importZip(app, withExtra(evil));
      expect([r.status, r.body.error]).toEqual([422, expect.stringContaining('leaves its folder')]);
    }
    expect((await importZip(app, withExtra('docs/readme.txt'))).status).toBe(201);

    const link = withExtra('docs/link');
    const at = link.indexOf(Buffer.from('docs/link'), link.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])));
    const central = at - 46;
    link.writeUInt16LE((3 << 8) | 20, central + 4);
    link.writeUInt32LE((0o120777 << 16) >>> 0, central + 38);
    expect((await importZip(app, link)).body.error).toContain('symbolic link');

    const many = writeZip(new Map<string, string | Buffer>([['workflow.json', workflowJson], ...[1, 2, 3, 4, 5].map((n) => [`f${n}`, 'x'] as const)]));
    expect((await importZip(app, many)).body.error).toContain('at most 5');

    const bomb = writeZip(new Map<string, string | Buffer>([['workflow.json', workflowJson], ['big.bin', Buffer.alloc(200_000)]]));
    expect((await importZip(app, bomb)).body.error).toMatch(/larger than|unpacks to more/);

    const huge = writeZip(new Map<string, string | Buffer>([['workflow.json', workflowJson], ['pad', Buffer.alloc(30_000, 'a')]]));
    expect((await importZip(app, huge)).status).toBe(413);

    expect((await importZip(app, Buffer.from('not a zip at all'))).status).toBe(422);
    expect((await importZip(app, writeZip(new Map([['readme.txt', 'no workflow here']])))).body.error).toContain('not an export');
    const tampered = writeZip(new Map<string, string | Buffer>([['workflow.json', Buffer.from(workflowJson.toString('utf8').replace('hooks.example.com', 'evil.example.com'))]]));
    expect((await importZip(app, tampered)).body.error).toContain('own hash');
    expect((await app.json<{ workflows: { name: string }[] }>('/api/workflows')).body.workflows.filter((w) => w.name === 'Zipped')).toHaveLength(1);
  });
});

describe('the live switch', () => {
  it('deactivating keeps the versions, stops a webhook with 409 and a schedule with a recorded reason, and activating restores both', async () => {
    const app = makeApp({ ACC_VAULT_PASSPHRASE: 'p1 test passphrase' });
    await app.services.workflowSecrets.put('HOOK_SIGN', 'sign-secret', { kind: 'personal', id: 'owner' });
    await optInTriggers(app);
    const id = await publish(app, 'Hooked', HOOK_FLOW);
    expect(await summaryOf(app, id)).toMatchObject({ active: true });

    const call = (delivery: string) => {
      const ts = String(Math.floor(Date.now() / 1000));
      const body = '{}';
      return app.request(`/hooks/workflows/${id}`, { method: 'POST', body, headers: { 'x-erza-timestamp': ts, 'x-erza-delivery': delivery, 'x-erza-signature': signWebhook('sign-secret', ts, delivery, body) } });
    };
    const job = () => scheduleEnv(app.services).jobs!('workflow', { id: 'p' } as never, { workflowId: id, id: 'sched-1' });

    expect((await call('d-live')).status).toBe(202);
    expect((await job()).ok).toBe(true);

    const off = await app.json<{ workflow: WorkflowSummary }>(`/api/workflows/${id}/deactivate`, { method: 'POST' });
    expect(off.body.workflow).toMatchObject({ active: false });
    expect(off.body.workflow.publishedVersionId).not.toBeNull();
    expect((await app.json<{ versions: unknown[] }>(`/api/workflows/${id}/versions`)).body.versions).toHaveLength(1);
    const refused = await call('d-off');
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toContain('switched off');
    expect(await job()).toEqual({ ok: false, skipped: true, text: expect.stringContaining('Skipped: this workflow is switched off') });

    expect((await app.json<{ workflow: WorkflowSummary }>(`/api/workflows/${id}/activate`, { method: 'POST' })).body.workflow.active).toBe(true);
    expect((await call('d-on')).status).toBe(202);
    expect((await job()).ok).toBe(true);
    expect((await app.json('/api/workflows/missing/deactivate', { method: 'POST' })).status).toBe(404);
  });
});

describe('per-workflow runs', () => {
  it('lists this workflow\'s runs newest first with version, trigger and cost, paged by a cursor', async () => {
    const app = makeApp();
    const id = await publish(app, 'Counted');
    const other = await publish(app, 'Other');
    const start = async (wf: string) => (await app.json<{ runId: string }>(`/api/workflows/${wf}/runs`, { method: 'POST', body: {} })).body.runId;
    const runs = [await start(id), await start(id), await start(id)];
    await start(other);
    for (const r of runs) await waitFor(async () => (await app.json<{ run: { status: string } }>(`/api/workflow-runs/${r}`)).body.run.status === 'finished', 30_000);

    const first = (await app.json<WorkflowRunsResponse>(`/api/workflows/${id}/runs?limit=2`)).body;
    expect(first.runs).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    expect(first.runs[0]).toMatchObject({ status: 'finished', versionNumber: 1, trigger: 'manual', costUsd: 0 });
    expect(first.runs[0].finishedAt).not.toBeNull();
    const second = (await app.json<WorkflowRunsResponse>(`/api/workflows/${id}/runs?limit=2&cursor=${first.nextCursor}`)).body;
    expect(second.runs).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect([...first.runs, ...second.runs].map((r) => r.id).sort()).toEqual([...runs].sort());
    expect(first.runs[0].startedAt >= first.runs[1].startedAt).toBe(true);

    expect((await app.json(`/api/workflows/${id}/runs?limit=0`)).status).toBe(400);
    expect((await app.json(`/api/workflows/${id}/runs?limit=100000`)).status).toBe(400);
    expect((await app.json(`/api/workflows/${id}/runs?cursor=garbage`)).status).toBe(400);
    expect((await app.json('/api/workflows/missing/runs')).status).toBe(404);
  });

  it('shows the reason of a failed run in the list', async () => {
    const app = makeApp();
    const id = await publish(app, 'Failing', HTTP_FLOW);
    const runId = (await app.json<{ runId: string }>(`/api/workflows/${id}/runs`, { method: 'POST', body: {} })).body.runId;
    await waitFor(async () => (await app.json<{ run: { status: string } }>(`/api/workflow-runs/${runId}`)).body.run.status === 'failed', 30_000);
    const failure = (await app.json<{ run: { failure: string } }>(`/api/workflow-runs/${runId}`)).body.run.failure;
    const listed = (await app.json<WorkflowRunsResponse>(`/api/workflows/${id}/runs`)).body.runs;
    expect(failure).toBeTruthy();
    expect(listed).toMatchObject([{ id: runId, status: 'failed', failure }]);
  });

  it('names the trigger: webhook, schedule and sub-workflow runs are told apart from manual ones', async () => {
    const app = makeApp({ ACC_VAULT_PASSPHRASE: 'p1 test passphrase' });
    await app.services.workflowSecrets.put('HOOK_SIGN', 'sign-secret', { kind: 'personal', id: 'owner' });
    await optInTriggers(app);
    const id = await publish(app, 'Hooked', HOOK_FLOW);
    const ts = String(Math.floor(Date.now() / 1000));
    await app.request(`/hooks/workflows/${id}`, { method: 'POST', body: '{}', headers: { 'x-erza-timestamp': ts, 'x-erza-delivery': 'd1', 'x-erza-signature': signWebhook('sign-secret', ts, 'd1', '{}') } });
    await scheduleEnv(app.services).jobs!('workflow', { id: 'p' } as never, { workflowId: id, id: 's1' });
    await waitFor(async () => (await app.json<WorkflowRunsResponse>(`/api/workflows/${id}/runs`)).body.runs.length === 2 || undefined);
    expect((await app.json<WorkflowRunsResponse>(`/api/workflows/${id}/runs`)).body.runs.map((r) => r.trigger).sort()).toEqual(['schedule', 'webhook']);

    const child = await publish(app, 'Child');
    const parent: WorkflowDefinition = {
      schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: { type: 'object' }, reducer: 'last' } }, entry: 'start',
      nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'sub', type: 'flow.subworkflow', config: { workflowId: child, output: 'out' } }, { id: 'end', type: 'flow.end', config: {} }],
      edges: [{ from: 'start', fromPort: 'next', to: 'sub', toPort: 'in' }, { from: 'sub', fromPort: 'next', to: 'end', toPort: 'in' }],
    };
    const parentId = await publish(app, 'Parent', parent);
    await app.json(`/api/workflows/${parentId}/runs`, { method: 'POST', body: {} });
    const kids = await waitFor(async () => { const r = (await app.json<WorkflowRunsResponse>(`/api/workflows/${child}/runs`)).body.runs; return r.length ? r : undefined; });
    expect(kids[0].trigger).toBe('sub-workflow');
  });
});

describe('templates', () => {
  const lang = celLanguage(2_000);

  it('every built-in template validates, covers the four areas, and holds only placeholders', () => {
    const all = templates();
    expect(all.length).toBeGreaterThanOrEqual(6);
    expect(all.length).toBeLessThanOrEqual(20);
    expect(new Set(all.map((t) => t.category))).toEqual(new Set(['business-ops', 'software-delivery', 'content-research', 'ops-monitoring']));
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
    for (const t of all) {
      const result = validateWorkflow(t.definition, lang);
      // The only errors are the placeholders the person fills in; they block publishing, not saving.
      expect(result.issues.filter((i) => i.level === 'error' && !i.message.startsWith('needs:')), t.id).toEqual([]);
      for (const n of t.definition.nodes) {
        const c = n.config as { profileId?: string; personaId?: string; connection?: string };
        if (n.type === 'model.call') expect(c.profileId, `${t.id}/${n.id}`).toBe('{{profile}}');
        expect(c.personaId).toBeUndefined();
        expect(c.connection).toBeUndefined();
      }
      expect(JSON.stringify(t)).not.toMatch(/https?:\/\/(?!hooks\.example)[^"]*|sk-|Bearer [A-Za-z0-9]{8}/);
    }
  });

  it('lists them and makes a personal draft from one, leaving the template as it was', async () => {
    const app = makeApp();
    const listed = (await app.json<WorkflowTemplatesResponse>('/api/workflow-templates')).body.templates;
    expect(listed.filter((t) => !t.team && !t.loop && !t.sdlc).map((t) => t.id)).toEqual(templates().map((t) => t.id));
    expect(listed.find((t) => t.id === 'team-review-loop')).toMatchObject({ title: 'Doer and reviewer', category: 'persona-team', team: { pattern: 'review-loop', minPersonas: 2, maxPersonas: 2 } });
    expect(listed.find((t) => t.id === 'team-pipeline')?.team?.maxPersonas).toBe(8);
    expect(listed.find((t) => t.id === 'project-loop')).toMatchObject({ title: 'Project review loop', category: 'software-delivery', loop: true });
    expect(listed.find((t) => t.id === 'release-notes')).toMatchObject({ category: 'software-delivery', needs: ['a model profile', 'secret RELEASE_NOTES_WEBHOOK_URL'] });

    const made = await app.json<WorkflowResponse>('/api/workflow-templates/release-notes/use', { method: 'POST' });
    expect(made.status).toBe(201);
    expect(made.body.workflow).toMatchObject({ name: 'Release notes', publishedVersionId: null, scope: { kind: 'personal' } });
    expect(made.body.draft.definition).toEqual(template('release-notes')!.definition);
    expect(made.body.issues.filter((i) => i.level === 'error').every((i) => i.message.startsWith('needs:'))).toBe(true);
    expect((await app.json('/api/workflow-templates/nope/use', { method: 'POST' })).status).toBe(404);
  });

  it('names the draft when asked, and refuses an empty name', async () => {
    const app = makeApp();
    const named = await app.json<WorkflowResponse>('/api/workflow-templates/release-notes/use', { method: 'POST', body: { name: 'Friday notes' } });
    expect(named.status).toBe(201);
    expect(named.body.workflow.name).toBe('Friday notes');
    expect((await app.json('/api/workflow-templates/release-notes/use', { method: 'POST', body: { name: '  ' } })).status).toBe(400);
  });
});

describe('sticky notes in the layout', () => {
  it('are saved in the layout, kept out of the definition, and held to the configured limits', async () => {
    const app = makeApp({ ACC_WORKFLOW_NOTES_MAX: '2', ACC_WORKFLOW_NOTE_CHARS: '20' });
    const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Noted' } })).body;
    const note = (id: string, text = 'remember this') => ({ id, x: 10, y: 20, w: 200, h: 80, text, color: 'yellow' });
    const save = (revision: number, layout: unknown) => app.json<WorkflowResponse & { error?: string }>(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision, definition: made.draft.definition, layout } });

    const saved = await save(1, { nodes: { start: { x: 0, y: 0 } }, notes: [note('n1'), note('n2')] });
    expect(saved.status).toBe(200);
    expect(saved.body.draft.layout.notes).toEqual([note('n1'), note('n2')]);
    expect(saved.body.draft.definition).toEqual(made.draft.definition);

    expect((await save(2, { nodes: {}, notes: [note('a'), note('b'), note('c')] })).status).toBe(400);
    expect((await save(2, { nodes: {}, notes: [note('a', 'x'.repeat(21))] })).status).toBe(400);
    expect((await save(2, { nodes: {}, notes: [note('a'), note('a')] })).status).toBe(400);
    expect((await save(2, { nodes: {}, notes: [{ ...note('a'), extra: 1 }] })).status).toBe(400);
    expect((await save(2, { nodes: {}, notes: [{ ...note('a'), w: 0 }] })).status).toBe(400);
    expect((await save(2, { nodes: { start: { x: 'left', y: 0 } } })).status).toBe(400);
    expect((await save(2, { nodes: {} })).status).toBe(200);
  });

  it('do not change the published version: the same definition with other notes is the same version', async () => {
    const app = makeApp();
    const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Same' } })).body;
    const put = (revision: number, layout: unknown) => app.json(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision, definition: made.draft.definition, layout } });
    await put(1, { nodes: {} });
    const v1 = (await app.json<{ version: { id: string } }>(`/api/workflows/${made.workflow.id}/publish`, { method: 'POST' })).body.version.id;
    await put(2, { nodes: {}, notes: [{ id: 'n', x: 0, y: 0, w: 10, h: 10, text: 'hi', color: 'blue' }] });
    expect((await app.json<{ version: { id: string } }>(`/api/workflows/${made.workflow.id}/publish`, { method: 'POST' })).body.version.id).toBe(v1);
  });
});
