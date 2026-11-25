import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { KnowledgeIndexState, Project } from '../../contracts/api.ts';
import { perfCounts } from '../../server/src/shared/perf-counters.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const counted = () => perfCounts()['index-state'] ?? 0;

describe('the index state', () => {
  it('is counted once per change, kept in the index, and read as saved after a restart', async () => {
    const dataDir = tempDir('kcount-data');
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1' }, [], dataDir);
    const made = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Counted' } })).body.project;
    fs.writeFileSync(path.join(made.path, 'a.md'), 'The kestrel hovers.');
    const state = async (on = app) => (await on.json<KnowledgeIndexState>(`/api/projects/${made.id}/knowledge/index`)).body;
    await app.json(`/api/projects/${made.id}/knowledge/reindex`, { method: 'POST' });
    expect((await state()).files).toBe(1);
    const before = counted();
    for (let i = 0; i < 3; i++) expect((await state()).files).toBe(1);
    expect(counted()).toBe(before);

    fs.writeFileSync(path.join(made.path, 'b.md'), 'The falcon stoops.');
    await app.json(`/api/projects/${made.id}/knowledge/search?q=falcon`);
    expect((await state()).files).toBe(2);
    expect(counted()).toBe(before + 1);

    fs.rmSync(path.join(made.path, 'a.md'));
    await app.json(`/api/projects/${made.id}/knowledge/search?q=falcon`);
    expect((await state()).files).toBe(1);

    const again = makeApp({ ACC_ARTIFACT_CACHE_MS: '1' }, [], dataDir);
    const now = counted();
    expect((await state(again)).files).toBe(1);
    expect(counted()).toBe(now);
  });
});

describe('an index written before the version counter', () => {
  it('gets the counter when opened, so its saved state follows later changes', async () => {
    const { IndexStore } = await import('../../server/src/features/knowledge/search/store.ts');
    const dataDir = tempDir('kcount-old');
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1' }, [], dataDir);
    const made = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Old' } })).body.project;
    fs.writeFileSync(path.join(made.path, 'a.md'), 'The osprey dives.');
    await app.json(`/api/projects/${made.id}/knowledge/reindex`, { method: 'POST' });
    const raw = IndexStore.open(app.config.dataDir, made.id);
    raw.db.exec(`DELETE FROM meta WHERE key IN ('version', 'state')`);
    raw.close();
    fs.writeFileSync(path.join(made.path, 'b.md'), 'The osprey nests.');
    await app.json(`/api/projects/${made.id}/knowledge/search?q=osprey`);
    expect((await app.json<KnowledgeIndexState>(`/api/projects/${made.id}/knowledge/index`)).body.files).toBe(2);
    fs.rmSync(path.join(made.path, 'a.md'));
    await app.json(`/api/projects/${made.id}/knowledge/search?q=osprey`);
    expect((await app.json<KnowledgeIndexState>(`/api/projects/${made.id}/knowledge/index`)).body.files).toBe(1);
  });
});
