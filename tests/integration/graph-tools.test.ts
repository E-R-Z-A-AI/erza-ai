import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PersonalResponse, Project } from '../../contracts/api.ts';
import { extractProject, GraphReader, GraphRepository } from '../../server/src/features/graph/index.ts';
import { overviewBlock, type PersonalSources } from '../../server/src/features/personal/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const write = (root: string, files: Record<string, string>) => { for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); } };

async function world(env: Record<string, string> = {}) {
  const home = tempDir('graph-tools');
  write(path.join(home, 'shop'), { 'package.json': JSON.stringify({ dependencies: { react: '19', stripe: '17' } }), 'docker-compose.yml': 'services:\n  db:\n    image: postgres\n', '.agents/specs/01-checkout.md': '# 01 — Checkout\n' });
  write(path.join(home, 'blog'), { 'package.json': JSON.stringify({ dependencies: { react: '19' } }) });
  write(path.join(home, 'lone'), { 'requirements.txt': 'markdown\n' });
  const app = makeApp({ ACC_GRAPH: '1', ACC_GRAPH_START_DELAY_MS: '0', ...env });
  const add = async (name: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: path.join(home, name) } })).body.project;
  app.services.graph.start();
  const [shop, blog, lone] = [await add('shop'), await add('blog'), await add('lone')];
  await new Promise((r) => setTimeout(r, 100));
  await app.services.graph.idle();
  const personal = (await app.json<PersonalResponse>('/api/personal', { method: 'POST', body: {} })).body.project;
  const tool = (projectId: string, name: string, body: unknown = {}) => app.json<{ text: string; error?: string }>(`/api/projects/${projectId}/tools/${name}`, { method: 'POST', body });
  const close = async () => { app.services.graph.stop(); await app.services.databases.close(); };
  return { app, shop, blog, lone, personal, tool, close };
}

describe('graph tools', () => {
  it('keep a project session inside its own project and the shared nodes, and let the personal space see every project', async () => {
    const w = await world();
    try {
      const own = `project:${w.shop.id}`;
      const other = `project:${w.blog.id}`;

      const mine = await w.tool(w.shop.id, 'graph-neighbours', { id: own });
      expect(mine.status).toBe(200);
      expect(mine.body.text).toContain('lib:npm:react');
      expect(mine.body.text).toMatch(/Extracted \d{4}-\d\d-\d\d \d\d:\d\d\./);

      const refused = await w.tool(w.shop.id, 'graph-neighbours', { id: other });
      expect(refused.status).toBe(403);
      expect(JSON.stringify(refused.body)).not.toContain('lib:npm');

      const shared = await w.tool(w.shop.id, 'graph-neighbours', { id: 'lib:npm:react' });
      expect(shared.body.text).toContain(own);
      expect(shared.body.text).not.toContain(other);
      expect((await w.tool(w.shop.id, 'graph-neighbours', { id: 'user:owner' })).body.text).not.toContain(other);

      expect((await w.tool(w.shop.id, 'graph-find', { query: 'blog' })).body.text).toContain('No node matches.');
      expect((await w.tool(w.shop.id, 'graph-find', { query: 'checkout', kind: 'spec' })).body.text).toContain('01 — Checkout');
      expect((await w.tool(w.shop.id, 'graph-path', { from: own, to: other })).status).toBe(403);

      const all = await w.tool(w.personal.id, 'graph-neighbours', { id: 'lib:npm:react' });
      expect(all.body.text).toContain(own);
      expect(all.body.text).toContain(other);
      expect((await w.tool(w.personal.id, 'graph-path', { from: own, to: other })).body.text).toMatch(/1\. project:.*\n2\. lib:npm:react.*\n3\. project:/);
      expect((await w.tool(w.personal.id, 'graph-path', { from: own, to: `project:${w.lone.id}` })).body.text).toContain('No path within 4 steps.');

      const overview = await w.tool(w.personal.id, 'graph-overview');
      expect(overview.body.text).toContain(`(${own})`);
      expect(overview.body.text).toContain('Shared by several: react (2)');
      expect((await w.tool(w.shop.id, 'graph-overview')).body.text).toContain('uses_lib');
    } finally { await w.close(); }
  }, 120_000);

  it('never show a person row left on disk from the retired people feature, in a project session or the personal space', async () => {
    const w = await world();
    try {
      const own = `project:${w.shop.id}`;
      const db = await w.app.services.databases.store('structured');
      await db.run("INSERT INTO graph_node (id, kind, label, project_id, origin, owner_id, visibility, attrs, updated_at) VALUES ('person:p1', 'person', 'Alias Bravo', NULL, 'person', 'owner', 'private', '{}', '2026-11-01')");
      await db.run("INSERT INTO graph_edge (src, dst, kind, source, conf, project_id, origin) VALUES ($1, 'person:p1', 'mentions_person', 'person', 1, $2, 'person')", [own, w.shop.id]);
      await db.run("INSERT INTO graph_edge (src, dst, kind, source, conf, project_id, origin) VALUES ('person:p1', 'lib:npm:react', 'concerns', 'code', 1, NULL, 'memory')");
      for (const space of [w.shop.id, w.personal.id]) {
        expect((await w.tool(space, 'graph-find', { query: 'Bravo' })).body.text).toContain('No node matches.');
        expect((await w.tool(space, 'graph-neighbours', { id: own })).body.text).not.toContain('person:');
        expect((await w.tool(space, 'graph-neighbours', { id: 'lib:npm:react' })).body.text).not.toContain('person:');
        expect((await w.tool(space, 'graph-neighbours', { id: 'person:p1' })).status).toBe(404);
        expect(JSON.stringify((await w.tool(space, 'graph-path', { from: own, to: 'person:p1' })).body)).not.toContain('Alias Bravo');
        expect((await w.tool(space, 'graph-overview')).body.text).not.toContain('Bravo');
      }
      expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM graph_node WHERE origin = 'person'"))[0].n).toBe(1);
    } finally { await w.close(); }
  }, 120_000);

  it('refuse bad input, an unknown node and a graph that is off', async () => {
    const w = await world();
    try {
      expect((await w.tool(w.shop.id, 'graph-find', { query: '' })).status).toBe(400);
      expect((await w.tool(w.shop.id, 'graph-find', { query: 'x', kind: 'nope' })).status).toBe(400);
      expect((await w.tool(w.shop.id, 'graph-neighbours', { id: 'lib:npm:missing' })).status).toBe(404);
      expect((await w.tool(w.shop.id, 'graph-path', { from: 'a' })).status).toBe(400);
    } finally { await w.close(); }
    const off = makeApp({ ACC_GRAPH: '0' });
    const p = (await off.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Off' } })).body.project;
    expect((await off.json(`/api/projects/${p.id}/tools/graph-overview`, { method: 'POST', body: {} })).status).toBe(503);
  });

  it('cut a reply at the configured limit with a marker, and a path at the configured depth', async () => {
    const w = await world({ ACC_GRAPH_TOOL_LIMIT: '2', ACC_GRAPH_PATH_MAX_DEPTH: '1' });
    try {
      const found = await w.tool(w.personal.id, 'graph-find', { query: 'o' });
      expect(found.body.text.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(2);
      expect(found.body.text).toContain('[more: cut at 2');
      expect((await w.tool(w.personal.id, 'graph-path', { from: `project:${w.shop.id}`, to: `project:${w.blog.id}` })).body.text).toContain('No path within 1 steps.');
    } finally { await w.close(); }
  }, 120_000);

  it('answer while an extraction is running, because no handler waits on one', async () => {
    const w = await world();
    try {
      let release = () => {};
      const slow = new Promise<number>((resolve) => { release = () => resolve(0); });
      vi.spyOn(w.app.services.graph, 'extract').mockReturnValue(slow);
      w.app.services.events.emit({ name: 'index-synced', projectId: w.shop.id });
      let idle = false;
      void w.app.services.graph.idle().then(() => { idle = true; });
      const answered = await w.tool(w.personal.id, 'graph-overview');
      expect(answered.status).toBe(200);
      expect((await w.tool(w.shop.id, 'graph-find', { query: 'react' })).status).toBe(200);
      expect(idle).toBe(false);
      release();
      await w.app.services.graph.idle();
      expect(idle).toBe(true);
    } finally { vi.restoreAllMocks(); await w.close(); }
  }, 120_000);
});

describe('the personal preamble from the graph (AC-5)', () => {
  it('is smaller than the project list it replaces on 15 projects', async () => {
    const config = loadConfig({ ...process.env, ACC_GRAPH: '1' });
    const home = tempDir('graph-preamble');
    const databases = new DatabaseProviders({ dataDir: tempDir('graph-preamble-data'), databaseUrl: '', databaseMaxConnections: 1 });
    try {
      const repo = await GraphRepository.open(databases);
      const rows = Array.from({ length: 15 }, (_, i) => ({ id: `${String(i).padStart(2, '0')}c0ffee1234`.slice(0, 12), name: `Project number ${i + 1}` }));
      for (const [i, p] of rows.entries()) {
        write(path.join(home, p.id), { 'package.json': JSON.stringify({ dependencies: { react: '19', hono: '4', [`lib-${i % 4}`]: '1' } }), 'docker-compose.yml': 'services:\n  db:\n    image: postgres\n', '.env.example': 'PORT=1\nTOKEN=\n' });
        const { graph, inputs } = extractProject({ id: p.id, name: p.name, path: path.join(home, p.id) }, config);
        await repo.replaceProject(p.id, graph, inputs + i);
      }
      const src: PersonalSources = {
        projects: () => rows.map((p, i) => ({ id: p.id, name: p.name, aliases: [], kind: 'software' as const, description: `A working project about topic ${i + 1}, with its own customers, deadlines and a long enough description to fill a line.`, goals: '', items: [{ id: 'a', text: 'Do something', done: false, createdAt: '2026-01-01' }], addedAt: '2026-01-01' })),
        withheld: () => null,
        sessions: () => [],
        card: () => null,
      };
      const before = overviewBlock(src, config);
      const lines = await new GraphReader(async () => repo, config).portfolio(rows.map((p) => ({ id: p.id, name: p.name })));
      expect(lines).not.toBeNull();
      const after = overviewBlock(src, config, lines);
      console.info(`personal preamble on 15 projects (characters): list ${before.length}, graph ${after.length}`);
      expect(after.length).toBeLessThan(before.length);
      expect(after).toContain('Shared by several: ');
    } finally { await databases.close(); }
  }, 60_000);
});
