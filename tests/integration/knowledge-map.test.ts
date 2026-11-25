import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AgentRelatedResponse, KnowledgeGraphResponse, KnowledgeMapFind, KnowledgePathResponse, KnowledgeMapFocus, KnowledgeMapLevel, KnowledgeMapResponse, Project } from '../../contracts/api.ts';
import { entities } from '../../server/src/features/knowledge/map/entities.ts';
import { entityEdges } from '../../server/src/features/knowledge/map/graph.ts';
import { fileLinks, linkTargets } from '../../server/src/features/knowledge/map/links.ts';
import { savedMapFile } from '../../server/src/features/knowledge/map/saved.ts';
import { KnowledgeMap } from '../../server/src/features/knowledge/map/service.ts';
import { KnowledgeSearch, type SearchModels } from '../../server/src/features/knowledge/search/service.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { FakeEmbeddings } from '../support/model-fakes.ts';

describe('explicit links', () => {
  const targets = linkTargets(['docs/plan.md', 'docs/Budget Notes.md', 'notes/ideas.md', 'README.md', 'img/chart.png', 'ملاحظات/خطة.md']);
  const links = (from: string, text: string) => fileLinks(from, text, targets).sort();

  it('resolves Markdown links relative to the file, then to the project root, ignoring anchors and case', () => {
    expect(links('docs/plan.md', 'See [ideas](../notes/ideas.md#top) and [chart](/img/chart.png "Chart") and [r](readme.MD).')).toEqual(['README.md', 'img/chart.png', 'notes/ideas.md']);
    expect(links('docs/plan.md', '[notes](Budget%20Notes.md)')).toEqual(['docs/Budget Notes.md']);
  });

  it('resolves wiki links by name, preferring the same folder', () => {
    expect(links('notes/ideas.md', 'Linked to [[plan]] and [[Budget Notes|budget]] and [[nowhere]].')).toEqual(['docs/Budget Notes.md', 'docs/plan.md']);
  });

  it('finds bare relative paths in text, Arabic names included, and nothing that only looks like one', () => {
    expect(links('README.md', 'Start with docs/plan.md, then ./notes/ideas.md; also ملاحظات/خطة.md.')).toEqual(['docs/plan.md', 'notes/ideas.md', 'ملاحظات/خطة.md']);
    expect(links('README.md', 'Version 1.5, e.g. this, https://example.com/docs/plan.md, mailto:a@b.md, ../outside/plan.md, README.md')).toEqual([]);
  });
});

describe('heuristic entities', () => {
  it('finds emails, handles, tags, dates, amounts and capitalised names, and skips hex colours and leading stop words', () => {
    const found = [...entities('Mail sara@example.com or @omar_k about #budget-2026 (not #ff5d73). Due 2026-03-01 or 3 March 2026, cost $1,200.50 or 900 JOD. The Payment Gateway team met Lena Haddad.').keys()].sort();
    expect(found).toEqual(['date:2026-03-01', 'date:3 march 2026', 'email:sara@example.com', 'handle:@omar_k', 'money:$1200.50', 'money:900jod', 'name:lena haddad', 'name:payment gateway', 'tag:#budget-2026']);
  });

  it('links files only through entities rare enough, and never through one held by too many files', () => {
    const found = new Map(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((f) => [f, new Map([['name:everyone', 'Everyone']])]));
    found.get('a')!.set('name:rare one', 'Rare One');
    found.get('b')!.set('name:rare one', 'Rare One');
    expect(entityEdges(found, 8, 1, 12)).toEqual([{ from: 'a', to: 'b', kind: 'entity', weight: 1.386, via: ['Rare One'] }]);
    expect(entityEdges(found, 8, 0, 12)).toHaveLength(28);
    expect(entityEdges(found, 8, 0, 4)).toHaveLength(1);
  });
});

function setup(env: Record<string, string> = {}, embeddings: FakeEmbeddings | null = null) {
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ...env }, [], tempDir('mdata'));
  const root = tempDir('mroot');
  const project = { id: 'p1', path: root };
  const models: SearchModels = { embeddings: () => embeddings, ocr: () => null, transcriber: () => null };
  const search = new KnowledgeSearch(app.config, app.services.artifacts, models);
  const map = new KnowledgeMap(app.config, search);
  const write = (rel: string, data: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  return { app, root, project, search, map, write };
}

const pairs = (r: KnowledgeMapResponse, kind: string) => r.edges.filter((e) => e.kind === kind).map((e) => `${e.from} -> ${e.to}`).sort();

describe('the knowledge map', () => {
  const corpus = (t: ReturnType<typeof setup>) => {
    t.write('index.md', '# Index\n[Cars](cars.md) and [[fruit]]\n');
    t.write('cars.md', 'a car, an automobile\n');
    t.write('vehicles.md', 'a vehicle in the garage\n');
    t.write('fruit.md', 'apple and banana\n');
  };

  it('without embeddings shows explicit links only and makes no model call', async () => {
    const t = setup();
    corpus(t);
    const r = await t.map.view(t.project, 100);
    expect(r.semantic).toBeNull();
    expect(pairs(r, 'link')).toEqual(['index.md -> cars.md', 'index.md -> fruit.md']);
    expect(pairs(r, 'meaning')).toEqual([]);
    expect(r.nodes.map((n) => n.path)).toEqual(['index.md', 'cars.md', 'fruit.md', 'vehicles.md']);
    expect(r.nodes[0]).toMatchObject({ type: 'md', folder: '.', degree: 2 });
    expect(r).toMatchObject({ totalNodes: 4, totalEdges: 2 });
  });

  it('adds the nearest files by mean passage vector once vectors exist, above the minimum similarity', async () => {
    const fake = new FakeEmbeddings();
    const t = setup({}, fake);
    corpus(t);
    await t.map.view(t.project, 100);
    await vi.waitFor(() => expect(t.search.state('p1').semantic?.vectors).toBe(4), { timeout: 15_000 });
    const queries = fake.calls.filter((c) => c.purpose === 'query').length;
    const r = await t.map.view(t.project, 100);
    expect(pairs(r, 'meaning')).toContain('cars.md -> vehicles.md');
    expect(pairs(r, 'meaning')).not.toContain('cars.md -> fruit.md');
    expect(r.edges.find((e) => e.kind === 'meaning' && e.to === 'vehicles.md')!.weight).toBeGreaterThan(0.9);
    expect(fake.calls.filter((c) => c.purpose === 'query').length).toBe(queries);

    const strict = setup({ ACC_KNOWLEDGE_MAP_MIN_SIMILARITY: '1.01' }, new FakeEmbeddings());
    corpus(strict);
    await strict.map.view(strict.project, 100);
    await vi.waitFor(() => expect(strict.search.state('p1').semantic?.vectors).toBe(4), { timeout: 15_000 });
    expect(pairs(await strict.map.view(strict.project, 100), 'meaning')).toEqual([]);
  });

  it('caps nodes and edges, most connected first, and rebuilds only when the index changes', async () => {
    const t = setup({ ACC_KNOWLEDGE_MAP_NODES: '2', ACC_KNOWLEDGE_MAP_EDGES: '1' });
    corpus(t);
    const r = await t.map.view(t.project, 100);
    expect(r.nodes.map((n) => n.path)).toEqual(['index.md', 'cars.md']);
    expect(r.edges).toEqual([{ from: 'index.md', to: 'cars.md', kind: 'link', weight: 1, via: [] }]);
    expect(r).toMatchObject({ totalNodes: 4, totalEdges: 2 });
    expect((await t.map.view(t.project, 1)).nodes).toHaveLength(1);

    const texts = vi.spyOn((await import('../../server/src/features/knowledge/search/store.ts')).IndexStore.prototype, 'texts');
    await t.map.view(t.project, 100);
    expect(texts).not.toHaveBeenCalled();
    t.write('more.md', 'see vehicles.md\n');
    await vi.waitFor(async () => expect((await t.map.related(t.project, 'more.md')).neighbours).toMatchObject([{ path: 'vehicles.md', kind: 'link' }]));
    expect(texts).toHaveBeenCalled();
    texts.mockRestore();
  });
  it('is saved per project and read again by a new instance, until the index changes or the saved copy is too big', async () => {
    const t = setup();
    corpus(t);
    const first = await t.map.view(t.project, 100);
    await vi.waitFor(() => expect(fs.existsSync(savedMapFile(t.app.config.dataDir, 'p1'))).toBe(true));

    const texts = vi.spyOn((await import('../../server/src/features/knowledge/search/store.ts')).IndexStore.prototype, 'texts');
    const restarted = new KnowledgeMap(t.app.config, t.search);
    expect(await restarted.view(t.project, 100)).toEqual(first);
    expect(texts).not.toHaveBeenCalled();

    t.write('more.md', 'see vehicles.md\n');
    await vi.waitFor(async () => expect((await new KnowledgeMap(t.app.config, t.search).related(t.project, 'more.md')).neighbours).toMatchObject([{ path: 'vehicles.md', kind: 'link' }]));
    expect(texts).toHaveBeenCalled();
    texts.mockRestore();

    const small = setup({ ACC_KNOWLEDGE_MAP_SAVED_BYTES: '10' });
    corpus(small);
    await small.map.view(small.project, 100);
    expect(fs.existsSync(savedMapFile(small.app.config.dataDir, 'p1'))).toBe(false);
  });
});

describe('the map route and the related-files tool', () => {
  it('serves the map and a file\'s neighbours, and refuses a bad limit or path', async () => {
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1' });
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Mapped' } })).body.project;
    fs.writeFileSync(path.join(p.path, 'a.md'), 'Read [b](b.md).\n');
    fs.writeFileSync(path.join(p.path, 'b.md'), 'b\n');

    const map = await app.json<KnowledgeMapResponse>(`/api/projects/${p.id}/knowledge/map?limit=10`);
    expect(map.status).toBe(200);
    expect(map.body.edges).toEqual([{ from: 'a.md', to: 'b.md', kind: 'link', weight: 1, via: [] }]);
    expect((await app.json(`/api/projects/${p.id}/knowledge/map?limit=0`)).status).toBe(400);
    expect((await app.json('/api/projects/nope/knowledge/map')).status).toBe(404);

    const tool = (body: unknown) => app.json<AgentRelatedResponse & { error?: string }>(`/api/projects/${p.id}/tools/related-files`, { method: 'POST', body });
    const related = await tool({ path: '.\\b.md' });
    expect(related.body).toMatchObject({ path: 'b.md', found: true, neighbours: [{ path: 'a.md', kind: 'link', from: 'a.md', to: 'b.md' }] });
    expect((await tool({ path: 'missing.md' })).body).toMatchObject({ found: false, neighbours: [] });
    expect((await tool({})).status).toBe(400);
  });

  it('serves the project as parts, any part opened, one file in focus and a search by name', async () => {
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ACC_KNOWLEDGE_MAP_PARTS: '3', ACC_KNOWLEDGE_MAP_FILES_FIRST: '1' });
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Parts' } })).body.project;
    const write = (rel: string, data: string) => { const f = path.join(p.path, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
    write('src/app/main.ts', "import { helper } from '../lib/helper.ts';\n");
    write('src/app/view.ts', "import { main } from './main.ts';\n");
    write('src/lib/helper.ts', 'export const helper = 1;\n');
    write('notes/plan.md', 'See [the helper](../src/lib/helper.ts).\n');
    write('README.md', 'Start here.\n');
    const base = `/api/projects/${p.id}/knowledge/map`;

    const map = (await app.json<KnowledgeMapResponse>(`${base}?limit=1`)).body;
    expect(map.overview.parts.map((x) => [x.key, x.files])).toEqual([['src', 3], ['./*', 1], ['notes', 1]]);
    expect(map.overview.links).toEqual([{ from: 'notes', to: 'src', kind: 'link', count: 1, via: [] }]);
    expect(map.totalByKind).toEqual({ link: 1, imports: 2, meaning: 0, entity: 0 });

    const src = (await app.json<KnowledgeMapLevel>(`${base}/part?path=src`)).body;
    expect(src.parts.map((x) => x.key)).toEqual(['src/app', 'src/lib']);
    expect(src.links).toEqual([{ from: 'src/app', to: 'src/lib', kind: 'imports', count: 1, via: [] }]);
    expect(src.outside).toEqual([{ from: 'notes', to: 'src/lib', kind: 'link', count: 1, via: [] }]);
    expect((await app.json<KnowledgeMapLevel>(`${base}/part?path=.%2F*`)).body.files.map((f) => f.path)).toEqual(['README.md']);

    const helper = (await app.json<KnowledgeMapFocus>(`${base}/file?path=src%2Flib%2Fhelper.ts`)).body;
    expect(helper.neighbours.map((n) => `${n.kind}:${n.path}`).sort()).toEqual(['imports:src/app/main.ts', 'link:notes/plan.md']);
    expect(helper.impact.further).toEqual([{ path: 'src/app/view.ts', depth: 2, kind: 'imports', through: 'src/app/main.ts' }]);
    expect((await app.json(`${base}/file`)).status).toBe(400);

    expect((await app.json<KnowledgeMapFind>(`${base}/find?q=help`)).body).toMatchObject({ total: 1, matches: [{ path: 'src/lib/helper.ts' }] });
    expect((await app.json(`${base}/find?q=`)).status).toBe(400);
    expect((await app.json('/api/projects/nope/knowledge/map/part?path=src')).status).toBe(404);
  });
});

describe('the map as a shape', () => {
  const code = (t: ReturnType<typeof setup>) => {
    for (const [dir, names] of [['server/sessions', ['manager', 'queue', 'stream', 'history']], ['web/search', ['SearchBox', 'SearchList', 'searchState']]] as const) {
      for (const name of names) t.write(`${dir}/${name}.ts`, names.filter((o) => o !== name).map((o) => `import { x } from './${o}.ts';`).join('\n') + '\nexport const x = 1;\n');
    }
    t.write('web/search/bridge.ts', "import { x } from '../../server/sessions/manager.ts';\nexport const y = x;\n");
    t.write('notes.md', 'nothing links here\n');
  };

  it('groups files by their links, names them, ranks hubs, places every file, and keeps the same version until the index changes', async () => {
    const t = setup();
    code(t);
    const r = await t.map.shape(t.project, [], true);
    expect(r.totalFiles).toBe(9);
    expect(r.capped).toBe(false);
    const groupOf = (id: string) => r.communities.find((c) => c.id === r.nodes.find((n) => n.id === id)!.community)!;
    expect(groupOf('server/sessions/queue.ts')).toBe(groupOf('server/sessions/stream.ts'));
    expect(groupOf('server/sessions/queue.ts')).not.toBe(groupOf('web/search/SearchList.ts'));
    expect(groupOf('server/sessions/queue.ts').name).toBe('sessions');
    expect(groupOf('notes.md')).toMatchObject({ loose: true });
    expect(r.hubs[0]).toBe('server/sessions/manager.ts');
    expect(r.nodes.find((n) => n.id === r.hubs[0])).toMatchObject({ hub: 1, usedBy: 4 });
    expect(r.nodes.every((n) => [n.x, n.y, n.z].every(Number.isFinite))).toBe(true);
    expect(r.method.communities).toMatch(/Louvain/);
    const again = await t.map.shape(t.project, [], true);
    expect(again.version).toBe(r.version);
    expect(again.nodes).toEqual(r.nodes);
    const groups = await t.map.shape(t.project, [], false);
    expect(groups.nodes).toEqual([]);
    expect(groups.communities.map((c) => c.name)).toEqual(r.communities.map((c) => c.name));

    t.write('web/search/extra.ts', "import { x } from './SearchBox.ts';\n");
    await vi.waitFor(async () => expect((await t.map.shape(t.project, [], true)).totalFiles).toBe(10));
    expect((await t.map.shape(t.project, [], true)).version).not.toBe(r.version);
  });

  it('above the node cap places only groups until one is opened, and finds the path between two files through the route', async () => {
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ACC_KNOWLEDGE_MAP_GRAPH_NODES: '4' });
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Shaped' } })).body.project;
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (const name of names) fs.writeFileSync(path.join(p.path, `${name}.ts`), names.filter((o) => o !== name && (o < 'd') === (name < 'd')).map((o) => `import { x } from './${o}.ts';`).join('\n'));
    fs.writeFileSync(path.join(p.path, 'g.ts'), "import { x } from './a.ts';\nimport { y } from './d.ts';\n");
    const r = await app.json<KnowledgeGraphResponse>(`/api/projects/${p.id}/knowledge/map/graph`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ capped: true, nodes: [] });
    expect(r.body.tubes.length).toBeGreaterThan(0);
    const target = r.body.communities.find((c) => !c.loose)!;
    const open = await app.json<KnowledgeGraphResponse>(`/api/projects/${p.id}/knowledge/map/graph?open=${target.id}`);
    expect(open.body.nodes).toHaveLength(target.files);
    expect(open.body.communities.find((c) => c.id === target.id)!.placed).toBe(true);

    const way = await app.json<KnowledgePathResponse>(`/api/projects/${p.id}/knowledge/map/path?from=b.ts&to=e.ts&kinds=imports`);
    expect(way.body).toMatchObject({ found: true });
    expect(way.body.steps.at(-1)!.path).toBe('e.ts');
    expect(way.body.steps.map((s) => s.path)).toContain('g.ts');
    expect((await app.json(`/api/projects/${p.id}/knowledge/map/path?from=b.ts`)).status).toBe(400);
    expect((await app.json('/api/projects/nope/knowledge/map/graph')).status).toBe(404);
  });
});
