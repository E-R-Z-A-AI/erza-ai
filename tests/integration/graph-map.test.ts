import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { GraphMapFindResponse, GraphMapOverview, GraphMapResponse } from '../../contracts/graph-map.ts';
import type { Project } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const write = (root: string, files: Record<string, string>) => { for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); } };

async function world(env: Record<string, string> = {}) {
  const home = tempDir('graph-map');
  const pkg = (deps: string[]) => JSON.stringify({ dependencies: Object.fromEntries(deps.map((d) => [d, '1'])) });
  const compose = 'services:\n  db:\n    image: postgres\n  cache:\n    image: redis\n';
  write(path.join(home, 'shop'), { 'package.json': pkg(['react', 'stripe', 'zod']), '.env.example': 'API_URL=\n', 'docker-compose.yml': compose, '.agents/specs/01-checkout.md': '# 01 — Checkout\n', '.agents/decisions/pick-stripe.md': '# Pick Stripe\n**Spec:** 01\n' });
  write(path.join(home, 'blog'), { 'package.json': pkg(['react', 'zod']), '.env.example': 'API_URL=\n', 'docker-compose.yml': compose });
  write(path.join(home, 'shop', 'admin'), { 'package.json': pkg(['react']), '.env.example': 'API_URL=\n', 'docker-compose.yml': compose });
  write(path.join(home, 'secret'), { 'package.json': pkg(['react', 'zod', 'only-secret']), '.env.example': 'API_URL=\n' });
  write(path.join(home, 'lone'), { 'requirements.txt': 'markdown\n' });
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, stdio: 'ignore' });
  git(path.join(home, 'blog'), 'init', '-q');
  git(path.join(home, 'blog'), 'commit', '-q', '--allow-empty', '-m', 'first');
  git(home, 'clone', '-q', path.join(home, 'blog'), path.join(home, 'blog-copy'));
  const app = makeApp({ ACC_GRAPH: '1', ACC_GRAPH_START_DELAY_MS: '0', ...env });
  const add = async (name: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: path.join(home, name) } })).body.project;
  app.services.graph.start();
  const [shop, blog, secret, lone, admin, blogCopy] = [await add('shop'), await add('blog'), await add('secret'), await add('lone'), await add('shop/admin'), await add('blog-copy')];
  await new Promise((r) => setTimeout(r, 100));
  await app.services.graph.idle();
  const map = () => app.json<GraphMapOverview>('/api/graph/map');
  const close = async () => { app.services.graph.stop(); await app.services.databases.close(); };
  return { app, shop, blog, secret, lone, admin, blogCopy, map, close };
}

describe('GET /api/graph/map', () => {
  it('shows independent projects by stack, with a part and a copy folded in, and only what truly links them', async () => {
    const w = await world();
    try {
      const { body, status } = await w.map();
      expect(status).toBe(200);
      expect(body.enabled).toBe(true);
      expect(body.counts).toEqual({ registered: 6, projects: 4, copies: 1, parts: 1 });
      expect(body.groups.map((g) => [g.family, g.cards.map((c) => c.name).sort()])).toEqual([['React / Next.js', ['blog', 'secret', 'shop']], ['Python', ['lone']]]);
      const shop = body.groups[0].cards.find((c) => c.name === 'shop')!;
      expect(shop).toMatchObject({ stack: ['React'], parts: [{ id: w.admin.id, name: 'admin', copies: 0 }], copies: [] });
      expect(body.groups[0].cards.find((c) => c.name === 'blog')?.copies).toEqual([{ id: w.blogCopy.id, name: 'blog-copy' }]);
      expect(JSON.stringify(body)).not.toContain('stripe');
      expect(body.libraries.find((l) => l.label === 'react')?.cards).toHaveLength(3);
      expect(body.links).toEqual([{ a: expect.any(String), b: expect.any(String), via: [{ kind: 'service', label: 'cache' }, { kind: 'service', label: 'db' }, { kind: 'env', label: 'api_url' }] }]);
      expect(new Set([body.links[0].a, body.links[0].b])).toEqual(new Set([w.shop.id, w.blog.id]));
      expect(body.extractedAt).toMatch(/^\d{4}-/);
    } finally { await w.close(); }
  }, 120_000);

  it('never draws a project excluded from memory, nor what only it uses, and refuses to expand it', async () => {
    const w = await world();
    try {
      await w.app.json(`/api/memory/projects/${w.secret.id}/excluded`, { method: 'PUT', body: { excluded: true } });
      const { body } = await w.map();
      expect(JSON.stringify(body)).not.toContain(w.secret.id);
      expect(body.counts.registered).toBe(5);
      expect(body.libraries.find((l) => l.label === 'react')?.cards).toHaveLength(2);
      expect((await w.app.json(`/api/graph/map/project/${w.secret.id}`)).status).toBe(403);
      expect((await w.app.json('/api/graph/map/project/nope')).status).toBe(404);
    } finally { await w.close(); }
  }, 120_000);

  it('finds the projects whose own libraries or specs hold the search, never an excluded one', async () => {
    const w = await world();
    try {
      await w.app.json(`/api/memory/projects/${w.secret.id}/excluded`, { method: 'PUT', body: { excluded: true } });
      const find = async (q: string) => (await w.app.json<GraphMapFindResponse>(`/api/graph/map/find?q=${encodeURIComponent(q)}`)).body.projectIds.sort();
      expect(await find('markdown')).toEqual([w.lone.id]);
      expect(await find('STRIPE')).toEqual([w.shop.id]);
      expect(await find('checkout')).toEqual([w.shop.id]);
      expect(await find('only-secret')).toEqual([]);
      expect(await find('zod')).toEqual([w.shop.id, w.blog.id].sort());
      expect(await find('  ')).toEqual([]);
    } finally { await w.close(); }
  }, 120_000);

  it('opens one project into its specs, decisions and libraries', async () => {
    const w = await world();
    try {
      const { body } = await w.app.json<GraphMapResponse>(`/api/graph/map/project/${w.shop.id}`);
      const by = (kind: string) => body.nodes.filter((n) => n.kind === kind).map((n) => n.label).sort();
      expect(by('spec')).toEqual(['01 — Checkout']);
      expect(by('decision')).toEqual(['Pick Stripe']);
      expect(by('library')).toEqual(['react', 'stripe', 'zod']);
      expect(body.nodes.every((n) => n.projectId === null || n.projectId === w.shop.id)).toBe(true);
    } finally { await w.close(); }
  }, 120_000);

  it('flags a model-made link as uncertain', async () => {
    const w = await world();
    try {
      await w.app.services.graph.putModelSummary(w.shop.id, 'A small online shop', 0.4);
      const { body } = await w.app.json<GraphMapResponse>(`/api/graph/map/project/${w.shop.id}`);
      expect(body.nodes.find((n) => n.kind === 'memory')?.label).toBe('A small online shop');
      expect(body.edges.find((e) => e.kind === 'meaning')).toMatchObject({ source: 'model', uncertain: true });
    } finally { await w.close(); }
  }, 120_000);

  it('cuts projects and shared libraries at the configured caps and says so', async () => {
    const w = await world({ ACC_GRAPH_MAP_NODES: '2', ACC_GRAPH_MAP_SHARED: '1', ACC_GRAPH_MAP_DETAIL: '1' });
    try {
      const { body } = await w.map();
      expect(body.groups.flatMap((g) => g.cards)).toHaveLength(2);
      expect(body.truncated.projects).toBe(true);
      const detail = (await w.app.json<GraphMapResponse>(`/api/graph/map/project/${w.shop.id}`)).body;
      expect(detail.nodes.filter((n) => n.kind === 'library')).toHaveLength(1);
      expect(detail.truncated.detail).toBe(true);
    } finally { await w.close(); }
  }, 120_000);

  it('answers disabled when the graph is off, and refuses a session token', async () => {
    const off = makeApp({ ACC_GRAPH: '0' });
    expect((await off.json<GraphMapOverview>('/api/graph/map')).body).toMatchObject({ enabled: false, groups: [] });
    const token = off.sessions.tokens.issue({ sessionId: 's1', projectId: 'p1' });
    expect((await off.request('/api/graph/map', { token })).status).toBe(403);
    expect((await off.request('/api/graph/map', { token: null })).status).toBe(401);
  });
});
