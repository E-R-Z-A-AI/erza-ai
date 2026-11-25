import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExternalConversion, ExternalSaveResponse } from '../../contracts/external-import.ts';
import { makeApp } from '../support/app.ts';

const basic = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'external-import', 'basic.json'), 'utf8'));

describe('importing a workflow file from another automation tool', () => {
  it('is on by default, and 0 switches it off', async () => {
    expect((await makeApp().json('/api/external-imports/preview', { method: 'POST', body: { workflow: basic } })).status).toBe(200);
    expect((await makeApp({ ACC_WORKFLOW_EXTERNAL_IMPORT: '0' }).json('/api/external-imports/preview', { method: 'POST', body: { workflow: basic } })).status).toBe(403);
  });

  it('saves a draft that is never published, switched on or run, with its issues and needs, and removes it again', async () => {
    const app = makeApp({ ACC_WORKFLOW_EXTERNAL_IMPORT: '1' });
    const preview = await app.json<ExternalConversion>('/api/external-imports/preview', { method: 'POST', body: { workflow: basic } });
    expect(preview.status).toBe(200);
    expect(preview.body.manifestHash).toBeTruthy();
    const count = async () => (await app.json<{ workflows: unknown[] }>('/api/workflows')).body.workflows.length;
    const before = await count();

    expect((await app.json('/api/external-imports', { method: 'POST', body: { workflow: basic, manifestHash: 'stale' } })).status).toBe(409);
    expect(await count()).toBe(before);

    const saved = await app.json<ExternalSaveResponse>('/api/external-imports', { method: 'POST', body: { workflow: basic, name: 'Leads', manifestHash: preview.body.manifestHash } });
    expect(saved.status).toBe(201);
    expect(saved.body.workflow).toMatchObject({ name: 'Leads', publishedVersionId: null, active: false });
    expect(saved.body.issues.some((i) => i.level === 'error')).toBe(true);
    expect(saved.body.conversion.needs.map((n) => n.kind)).toEqual(expect.arrayContaining(['connection', 'review']));
    expect(saved.body.draft.layout.notes?.length).toBe(1);
    const runs = await app.json<{ runs: unknown[] }>(`/api/workflows/${saved.body.workflow.id}/runs`);
    expect(runs.body.runs).toEqual([]);
    expect(await count()).toBe(before + 1);

    expect((await app.json(`/api/external-imports/${saved.body.importId}`, { method: 'DELETE' })).status).toBe(200);
    expect(await count()).toBe(before);
  });

  it('refuses an oversized file with the cap named, and creates nothing', async () => {
    const app = makeApp({ ACC_WORKFLOW_EXTERNAL_IMPORT: '1', ACC_EXTERNAL_IMPORT_BYTES: '500' });
    const r = await app.json<{ error?: string; message?: string }>('/api/external-imports/preview', { method: 'POST', body: { workflow: basic } });
    expect(r.status).toBe(413);
    expect(JSON.stringify(r.body)).toContain('ACC_EXTERNAL_IMPORT_BYTES');
    expect((await app.json<{ workflows: unknown[] }>('/api/workflows')).body.workflows).toEqual([]);
  });
});
