import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import { composeServices, envNames } from '../../server/src/features/graph/extract/compose.ts';
import { readDependencies } from '../../server/src/features/graph/extract/manifests.ts';
import { extractProject, GraphRepository } from '../../server/src/features/graph/index.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const write = (root: string, files: Record<string, string>) => { for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); } };
const LIMITS = { graphFileBytes: 262_144, graphScanDepth: 4, graphScanFolders: 500, graphScanFiles: 60, graphHarnessFiles: 300 };

describe('graph extractors', () => {
  it('read dependencies per ecosystem, Compose service names, and settings names without their values', () => {
    expect(readDependencies([
      { name: 'package.json', rel: 'package.json', text: JSON.stringify({ dependencies: { react: '19' }, devDependencies: { vitest: '4' } }) },
      { name: 'requirements.txt', rel: 'requirements.txt', text: 'Django>=5\n# comment\nrequests==2 # pinned\n-r other.txt\n' },
      { name: 'pom.xml', rel: 'pom.xml', text: '<dependency><groupId>org.slf4j</groupId><artifactId>slf4j-api</artifactId></dependency>' },
      { name: 'Gemfile', rel: 'Gemfile', text: "gem 'rails', '~> 8'\n" },
      { name: 'composer.json', rel: 'composer.json', text: JSON.stringify({ require: { php: '>=8', 'laravel/framework': '11' } }) },
      { name: 'App.csproj', rel: 'src/App.csproj', text: '<PackageReference Include="Serilog" Version="4" />' },
    ]).map((d) => `${d.ecosystem}:${d.name}`)).toEqual(['npm:react', 'npm:vitest', 'pypi:django', 'pypi:requests', 'maven:org.slf4j:slf4j-api', 'gem:rails', 'composer:laravel/framework', 'nuget:Serilog']);
    expect(composeServices('version: "3"\nservices:\n  db:\n    image: postgres\n    ports:\n      - 5432\n  # a note\n  cache:\n    image: redis\nvolumes:\n  data:\n')).toEqual(['db', 'cache']);
    expect(envNames('DATABASE_URL=postgres://user:hunter2@x/db\n# OLD=1\nexport API_KEY=sk-live-123\n')).toEqual(['DATABASE_URL', 'API_KEY']);
  });
});

let written: string[] = [];
const writer = scriptedProvider('writer', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'w-1' });
  for (const p of written) {
    ctx.emit({ kind: 'tool', phase: 'call', toolId: p, name: 'Write', summary: p, paths: [p] });
    ctx.emit({ kind: 'tool', phase: 'result', toolId: p, name: 'Write', summary: p });
  }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

describe('the personal graph', () => {
  it('links projects through shared libraries, keeps names not values, writes nothing on an unchanged rerun, records what a session touched, and forgets a removed project', async () => {
    const home = tempDir('graph-projects');
    const shop = path.join(home, 'shop');
    const blog = path.join(home, 'blog');
    write(shop, {
      'package.json': JSON.stringify({ name: 'shop', dependencies: { react: '19', stripe: '17' } }),
      'docker-compose.yml': 'services:\n  db:\n    image: postgres\n  cache:\n    image: redis\n',
      '.env.example': 'DATABASE_URL=postgres://user:hunter2@localhost/shop\nSTRIPE_KEY=sk_test_secretvalue\n',
      '.agents/specs/01-checkout.md': '# 01 — Checkout\n',
      '.agents/decisions/payments.md': '# Pay with Stripe\n\n**Spec:** 01\n',
    });
    write(blog, { 'package.json': JSON.stringify({ name: 'blog', dependencies: { react: '19' } }), 'requirements.txt': 'markdown\n' });

    const app = makeApp({ ACC_GRAPH: '1', ACC_GRAPH_START_DELAY_MS: '0' }, [writer]);
    const graph = app.services.graph;
    graph.start();
    try {
      const a = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: shop } })).body.project;
      const b = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: blog } })).body.project;
      await graph.idle();
      const repo = await graph.repository();

      const users = (await repo.neighbours('lib:npm:react', 10, null)).filter((n) => n.edge.kind === 'uses_lib').map((n) => n.node.label).sort();
      expect(users).toEqual(['blog', 'shop']);
      const shopLinks = (await repo.neighbours(`project:${a.id}`, 50, null)).map((n) => `${n.edge.kind} ${n.node.id}`);
      expect(shopLinks).toEqual(expect.arrayContaining(['uses_service service:db', 'uses_service service:cache', `needs_env env:${a.id}:DATABASE_URL`, `needs_env env:${a.id}:STRIPE_KEY`, 'uses_lib lib:npm:stripe', 'owns user:owner']));
      expect((await repo.neighbours(`decision:${a.id}:payments`, 10, null)).map((n) => `${n.edge.kind} ${n.node.label}`)).toContain('decides 01 — Checkout');
      expect((await repo.find('checkout', 10, null)).map((n) => n.kind)).toEqual(['spec']);

      const dump = JSON.stringify(await repo.find('', 1000, null));
      expect(dump).not.toContain('hunter2');
      expect(dump).not.toContain('secretvalue');

      expect(await graph.extract(a.id)).toBe(0);
      write(shop, { 'package.json': JSON.stringify({ name: 'shop', dependencies: { react: '19' } }) });
      expect(await graph.extract(a.id)).toBeGreaterThan(0);
      expect(await repo.node('lib:npm:stripe')).toBeNull();

      written = ['src/cart.ts'];
      const sid = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: a.id, provider: 'writer', prompt: 'fix the cart' } })).body.session.id;
      await waitFor(async () => !app.sessions.isActive(sid));
      await graph.idle();
      await waitFor(async () => (await repo.neighbours(`file:${a.id}:src/cart.ts`, 10, null)).some((n) => n.edge.kind === 'touched' && n.node.id === `session:${sid}`));

      expect((await app.request(`/api/projects/${a.id}`, { method: 'DELETE' })).status).toBeLessThan(300);
      await graph.idle();
      expect(await repo.counts(a.id)).toEqual({ nodes: 0, edges: 0 });
      expect((await repo.neighbours('lib:npm:react', 10, null)).map((n) => n.node.label)).toEqual(['blog']);
      expect(await repo.node('service:db')).toBeNull();
      expect(b.id).toBeTruthy();
    } finally { graph.stop(); await app.services.databases.close(); }
  }, 120_000);
});

// The repository on the server database as well: what runs on PGlite must run on Postgres.
const server = process.env.ACC_TEST_POSTGRES_URL;
describe.skipIf(!server)('the graph repository on Postgres', () => {
  it('replaces a project subgraph, skips an unchanged one, and removes it', async () => {
    const root = tempDir('graph-pg');
    write(root, { 'package.json': JSON.stringify({ dependencies: { express: '5' } }), '.env.example': 'PORT=3000\n' });
    const databases = new DatabaseProviders({ dataDir: tempDir('graph-pg-data'), databaseUrl: server!, databaseMaxConnections: 2 });
    const id = `pg-${Date.now()}`;
    try {
      const repo = await GraphRepository.open(databases);
      const { graph, inputs } = extractProject({ id, name: 'api', path: root }, LIMITS);
      expect(await repo.replaceProject(id, graph, inputs)).toBeGreaterThan(0);
      expect(await repo.replaceProject(id, graph, inputs)).toBe(0);
      expect((await repo.neighbours(`project:${id}`, 10, null)).map((n) => n.edge.kind).sort()).toEqual(['needs_env', 'owns', 'uses_lib']);
      await repo.removeProject(id);
      expect(await repo.counts(id)).toEqual({ nodes: 0, edges: 0 });
    } finally { await databases.close(); }
  }, 60_000);
});
