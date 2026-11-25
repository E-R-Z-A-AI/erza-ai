import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { KnowledgeSearch, type SearchModels } from '../../server/src/features/knowledge/search/service.ts';
import { IndexStore, indexFile } from '../../server/src/features/knowledge/search/store.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { FakeEmbeddings } from '../support/model-fakes.ts';

function setup(env: Record<string, string> = {}, embeddings: FakeEmbeddings | null = null) {
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ...env }, [], tempDir('cdata'));
  const root = tempDir('croot');
  const project = { id: 'p1', path: root };
  const models: SearchModels = { embeddings: () => embeddings, ocr: () => null, transcriber: () => null };
  const search = new KnowledgeSearch(app.config, app.services.artifacts, models);
  const write = (rel: string, data: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  const settled = (n: number, on = search) => vi.waitFor(() => expect(on.state(project.id).semantic?.vectors).toBe(n), { timeout: 15_000 });
  return { app, root, project, models, search, write, settled };
}

const BILLING = `export function payInvoice() {\n  return 1;\n}\n${'// filler line about nothing in particular\n'.repeat(60)}`;

describe('code index: symbols and the embed-code choice', () => {
  it('keeps 0 and 1 as off and all, and refuses another value', () => {
    const mode = (v?: string) => loadConfig({ ...(v === undefined ? {} : { ACC_KNOWLEDGE_EMBED_CODE: v }) }).knowledgeEmbedCode;
    expect([mode(), mode('0'), mode('1'), mode('off'), mode('files'), mode('all')]).toEqual(['files', 'off', 'all', 'off', 'files', 'all']);
    expect(() => mode('some')).toThrow(/ACC_KNOWLEDGE_EMBED_CODE must be one of off, files, all/);
  });

  it('stores symbols with the file and reads their words as part of the passage name', async () => {
    const t = setup();
    t.write('src/users.ts', 'export class UserStore {\n  getUserById(id: string) {\n    return id;\n  }\n}\n');
    t.write('README.md', '# Title\n');
    await t.search.ready(t.project);
    const store = IndexStore.open(t.app.config.dataDir, 'p1');
    try {
      expect(store.outline('src/users.ts')).toMatchObject({ file: { lines: 5 }, symbols: [{ name: 'UserStore', kind: 'class', line: 1 }, { name: 'getUserById', kind: 'method', line: 2 }] });
      expect((store.db.prepare(`SELECT name FROM passage WHERE path = 'src/users.ts'`).get() as { name: string }).name).toBe('src users ts user store get user by id');
      expect(store.outline('README.md')).toMatchObject({ file: { lines: 1 }, symbols: [] });
      store.put({ path: 'src/users.ts', bytes: 1, modifiedAt: 'x', type: 'ts', skip: null }, []);
      expect(store.outline('src/users.ts')!.symbols).toEqual([]);
    } finally { store.close(); }
    expect((await t.search.search(t.project, 'user by id', 5, [])).hits[0]).toMatchObject({ path: 'src/users.ts' });
  });

  it('rebuilds an index from an older schema instead of failing on it', async () => {
    const t = setup();
    t.write('src/a.ts', 'export function quokka() {}\n');
    const file = indexFile(t.app.config.dataDir, 'p1');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE file(path TEXT PRIMARY KEY, bytes INTEGER NOT NULL, modified_at TEXT NOT NULL, type TEXT NOT NULL, skip TEXT);
      INSERT INTO file VALUES ('gone.ts', 1, 'x', 'ts', NULL);
      CREATE TABLE vector(id INTEGER PRIMARY KEY, service TEXT NOT NULL, data BLOB NOT NULL);
      PRAGMA user_version = 5;`);
    old.close();
    const found = await t.search.search(t.project, 'quokka', 5, []);
    expect(found.hits.map((h) => h.path)).toEqual(['src/a.ts']);
    expect((await t.search.outline(t.project, 'src/a.ts')).symbols).toEqual([{ name: 'quokka', kind: 'function', line: 1 }]);
    expect(found.index.files).toBe(1);
  });

  it('off reads prose only; files adds one vector per code file, found by meaning and mapped to its first passage', async () => {
    const off = new FakeEmbeddings();
    const a = setup({ ACC_KNOWLEDGE_EMBED_CODE: 'off' }, off);
    a.write('notes.md', 'a red car\n');
    a.write('src/billing.ts', BILLING);
    await a.search.search(a.project, 'car', 5, []);
    await a.settled(1);
    expect(off.calls.flatMap((c) => c.texts).some((x) => x.startsWith('src/billing.ts'))).toBe(false);

    const fake = new FakeEmbeddings();
    const t = setup({ ACC_KNOWLEDGE_EMBED_CODE: 'files' }, fake);
    t.write('notes.md', 'a red car\n');
    t.write('src/billing.ts', BILLING);
    const first = await t.search.search(t.project, 'car', 5, []);
    expect(first.index.semantic).toMatchObject({ passages: 2 });
    await t.settled(2);
    const sent = fake.calls.filter((c) => c.purpose === 'document').flatMap((c) => c.texts);
    expect(sent.filter((x) => x.startsWith('src/billing.ts'))).toHaveLength(1);
    expect(sent.find((x) => x.startsWith('src/billing.ts'))).toMatch(/^src\/billing\.ts\npayInvoice\nexport function payInvoice/);
    expect(t.search.state(t.project.id).passages).toBeGreaterThan(2);

    const byMeaning = await t.search.search(t.project, 'budget payment', 5, []);
    expect(byMeaning.hits.map((h) => h.path)).toEqual(['src/billing.ts']);
    expect(byMeaning.hits[0]).toMatchObject({ byMeaning: true, location: 'line 1' });
    const store = IndexStore.open(t.app.config.dataDir, 'p1');
    try { expect(store.db.prepare('SELECT count(*) AS n FROM vector WHERE summary = 1').get()).toEqual({ n: 1 }); } finally { store.close(); }
  });

  it('all replaces a file summary with its passages\' own vectors', async () => {
    const fake = new FakeEmbeddings();
    const t = setup({ ACC_KNOWLEDGE_EMBED_CODE: 'files' }, fake);
    t.write('src/billing.ts', BILLING);
    await t.search.search(t.project, 'invoice', 5, []);
    await t.settled(1);
    const all = new KnowledgeSearch({ ...t.app.config, knowledgeEmbedCode: 'all' }, t.app.services.artifacts, t.models);
    const total = all.state(t.project.id).semantic!.passages;
    expect(total).toBeGreaterThan(1);
    expect(all.state(t.project.id).semantic!.vectors).toBe(0);
    await all.ready(t.project);
    await t.settled(total, all);
    const store = IndexStore.open(t.app.config.dataDir, 'p1');
    try { expect(store.db.prepare('SELECT count(*) AS n FROM vector WHERE summary = 1').get()).toEqual({ n: 0 }); } finally { store.close(); }
  });
});
