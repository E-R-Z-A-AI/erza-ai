import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentsState, EvalOverview, EvalRun, Project, SessionResponse } from '../../contracts/api.ts';
import { documentsSource } from '../../server/src/features/documents/index.ts';
import { graphSource } from '../../server/src/features/graph/index.ts';
import { estimateRun, generateChecks, knowledgeIndexSource, KnowledgeMap, KnowledgeRetrieval, KnowledgeSearch, runChecks, SourceUnavailable, sourcesFor, type KnowledgeSource } from '../../server/src/features/knowledge/index.ts';
import { sessionSearchSource } from '../../server/src/features/session-search/index.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
let embedServer: http.Server;
let embedUrl = '';
let embedDown = false;

const vector = (text: string) => {
  const v = new Array(64).fill(0);
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 64, 7)] += 1;
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};

beforeAll(async () => {
  embedServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (embedDown) { res.statusCode = 500; res.end(JSON.stringify({ error: 'model not loaded' })); return; }
      res.end(JSON.stringify({ embeddings: (JSON.parse(body) as { input: string[] }).input.map(vector) }));
    });
  });
  await new Promise<void>((r) => embedServer.listen(0, '127.0.0.1', r));
  embedUrl = `http://127.0.0.1:${(embedServer.address() as AddressInfo).port}`;
});
afterAll(() => { embedServer.close(); for (const d of dirs) removeTree(d); });

const write = (root: string, files: Record<string, string>) => { for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); } };

const scripted = scriptedProvider('scripted', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p-1', model: 'scripted' });
  ctx.emit({ kind: 'text', text: 'Updated the zanzibar-ledger.md notes about the refund rounding.' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

// Two projects that share a library, one with a notes file only it holds, and one finished conversation in the first.
const PHONE_HOST = 'mybox.tail1234.ts.net';

async function world(env: Record<string, string> = {}) {
  const app = makeApp({ ACC_GRAPH: '1', ACC_GRAPH_START_DELAY_MS: '3600000', ACC_DOCUMENTS_EMBED_URL: embedUrl, ACC_DOCUMENTS_RERANK: '0', ...env }, [scripted]);
  app.services.graph.start();
  const shopRoot = tempDir('src-shop');
  const blogRoot = tempDir('src-blog');
  dirs.push(shopRoot, blogRoot);
  write(shopRoot, { 'package.json': JSON.stringify({ name: 'shop', dependencies: { '@sendgrid/mail': '8', react: '19' } }), 'refunds.md': '# Refund policy\n\n## Time limit\nA customer may return a parcel within fourteen days.\n\n## Cash on delivery\nCash orders are refunded by bank transfer.\n',
    '.agents/specs/02-storage.md': '# Where orders are kept\n', '.agents/decisions/order-store.md': '# Orders stay in one database\n\n**Spec:** 02\n' });
  write(blogRoot, { 'package.json': JSON.stringify({ name: 'blog', dependencies: { react: '19' } }), 'recipes.md': '# Recipes\n\n## Lemon cake\nWhisk the lemon zest into the batter with sugar.\n' });
  const add = async (root: string, name: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root, name } })).body.project;
  const shop = await add(shopRoot, 'shop');
  const blog = await add(blogRoot, 'blog');
  await app.services.graph.idle();
  for (const p of [shop, blog]) {
    await app.json(`/api/projects/${p.id}/documents/reindex`, { method: 'POST' });
    await waitFor(async () => { const s = (await app.json<DocumentsState>(`/api/projects/${p.id}/documents`)).body; return !s.running && s.indexedAt ? s : null; });
  }
  const sid = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: shop.id, provider: 'scripted', prompt: 'Tidy the ledger notes' } })).body.session.id;
  await waitFor(async () => !app.sessions.isActive(sid));
  const title = app.sessions.list().find((s) => s.id === sid)!.title;
  const search = new KnowledgeSearch(app.config, app.services.artifacts, app.services.models);
  const retrieval = new KnowledgeRetrieval(app.config, search, new KnowledgeMap(app.config, search));
  const records = [shop, blog].map((p) => ({ id: p.id, name: p.name, path: p.path, kind: p.kind }));
  const inScope = (ids: string[] | null) => records.filter((p) => !ids || ids.includes(p.id));
  const sources: KnowledgeSource[] = [
    knowledgeIndexSource({ retrieval, search, projects: inScope, activity: (id) => app.sessions.activity(id) }),
    documentsSource(app.services.documents, inScope),
    sessionSearchSource(app.services.sessionSearch),
    graphSource(() => app.services.graph.repository(), app.config.graphToolLimit),
  ];
  return { app, shop, blog, sid, title, sources, projects: [shop, blog].map((p) => ({ id: p.id, name: p.name, root: p.path })) };
}

const close = (app: TestApp) => { app.services.graph.stop(); return app.services.databases.close(); };

describe('knowledge sources and their evaluation (spec 07)', () => {
  it('AC-1: each of the four sources returns hits with an id, a ref and a score, and keeps to the projects it is given', async () => {
    const w = await world();
    try {
      const queries: Record<string, string> = { 'knowledge-index': 'lemon zest batter', documents: 'lemon zest batter', 'session-search': 'zanzibar-ledger', graph: 'sendgrid' };
      const elsewhere: Record<string, string> = { 'knowledge-index': 'refund policy parcel', documents: 'refund policy parcel', 'session-search': 'zanzibar-ledger', graph: 'sendgrid' };
      expect(w.sources.map((s) => s.id)).toEqual(['knowledge-index', 'documents', 'session-search', 'graph']);
      for (const source of w.sources) {
        const all = await source.search(queries[source.id], { projects: null }, 5);
        expect(all.length, source.id).toBeGreaterThan(0);
        for (const h of all) expect(h, source.id).toMatchObject({ sourceId: source.id, ref: expect.stringMatching(/.+/), score: expect.any(Number) });
        const scoped = await source.search(elsewhere[source.id], { projects: [w.blog.id] }, 5);
        expect(scoped.every((h) => h.projectId === null || h.projectId === w.blog.id), source.id).toBe(true);
        if (source.id === 'graph') expect(scoped.map((h) => h.snippet).join(' ')).not.toContain('shop');
        else { expect(scoped.map((h) => h.ref), source.id).not.toContain('refunds.md'); expect(scoped.map((h) => h.ref), source.id).not.toContain(w.sid); }
      }
      const people = await w.sources[3].search('sendgrid', { projects: null }, 5);
      expect(people[0].snippet).toContain('shop');
    } finally { await close(w.app); }
  }, 120_000);

  it('AC-2: a generated check set comes from the fixture, and each expected answer is present in it', async () => {
    const w = await world();
    try {
      const sessions = [{ id: w.sid, title: w.title, files: ['zanzibar-ledger.md'] }];
      const checks = generateChecks(w.projects, sessions, 100);
      expect([...new Set(checks.map((c) => c.from.split(':')[0]))].sort()).toEqual(['decision', 'heading', 'library', 'session']);
      expect(generateChecks(w.projects, sessions, 3)).toHaveLength(3);
      for (const check of checks) {
        const kind = check.from.split(':')[0];
        const rest = check.from.slice(kind.length + 1);
        expect(check.expected.length).toBeGreaterThan(0);
        if (kind === 'library') {
          const users = w.projects.filter((p) => rest in (JSON.parse(fs.readFileSync(path.join(p.root, 'package.json'), 'utf8')).dependencies as object)).map((p) => p.name);
          expect([...check.expected].sort()).toEqual(users.sort());
        } else if (kind === 'heading') {
          const [rel, heading] = rest.split('#');
          const owner = w.projects.find((p) => fs.existsSync(path.join(p.root, rel)))!;
          expect(fs.readFileSync(path.join(owner.root, rel), 'utf8')).toMatch(new RegExp(`^#{1,2} ${heading}$`, 'm'));
          expect(check.expected).toEqual([rel]);
        } else if (kind === 'decision') {
          expect(check.question).toBe('What does the decision "Orders stay in one database" govern?');
          expect(check.expected).toEqual(['Where orders are kept']);
        } else {
          expect(check.expected).toEqual([w.title]);
        }
        expect(sourcesFor(check).length).toBeGreaterThan(0);
      }
    } finally { await close(w.app); }
  }, 120_000);

  it('AC-3: a run reports correctness, latency and tokens per route and per source, with the two stores on the same checks', async () => {
    const w = await world();
    try {
      const checks = generateChecks(w.projects, [{ id: w.sid, title: w.title, files: ['zanzibar-ledger.md'] }], 100);
      const route = (q: string) => (q.startsWith('Which projects') ? 'cross-project' : q.startsWith('Which conversation') ? 'recall' : 'knowledge');
      const { results, report } = await runChecks(checks, { sources: w.sources, scope: { projects: null }, limit: 5, charsPerToken: w.app.config.evalCharsPerToken, route });
      const row = (r: string, s: string) => report.find((x) => x.route === r && x.sourceId === s)!;
      expect(report.map((r) => `${r.route}/${r.sourceId}`)).toEqual(['cross-project/graph', 'knowledge/documents', 'knowledge/graph', 'knowledge/knowledge-index', 'recall/session-search']);
      expect(row('knowledge', 'graph').checks).toBe(1);
      expect(row('knowledge', 'knowledge-index').checks).toBe(row('knowledge', 'documents').checks);
      expect(row('knowledge', 'knowledge-index').checks).toBe(checks.filter((c) => c.from.startsWith('heading')).length);
      for (const r of report) expect(r, `${r.route}/${r.sourceId}`).toMatchObject({ correctness: 1, inconclusive: 0, missed: 0, medianLatencyMs: expect.any(Number), medianTokens: expect.any(Number) });
      expect(results.every((r) => r.found === true && (r.tokens ?? 0) > 0)).toBe(true);
    } finally { await close(w.app); }
  }, 120_000);

  it('AC-4: a model that is down makes a check inconclusive, counted apart from a miss and never a pass', async () => {
    const w = await world();
    try {
      const checks = generateChecks(w.projects, [], 100).filter((c) => c.from.startsWith('heading'));
      const run = (sources: KnowledgeSource[]) => runChecks(checks, { sources, scope: { projects: null }, limit: 5, charsPerToken: 4, route: () => 'knowledge' });
      embedDown = true;
      let down: Awaited<ReturnType<typeof run>>;
      try { down = await run([w.sources[0], w.sources[1]]); } finally { embedDown = false; }
      expect(down.results.filter((r) => r.sourceId === 'documents').every((r) => r.found === 'inconclusive' && r.tokens === null)).toBe(true);
      expect(down.report.find((r) => r.sourceId === 'documents')).toMatchObject({ checks: checks.length, found: 0, missed: 0, inconclusive: checks.length, correctness: null });
      expect(down.report.find((r) => r.sourceId === 'knowledge-index')).toMatchObject({ inconclusive: 0, correctness: 1 });

      const broken: KnowledgeSource = { id: 'documents', search: async () => { throw new Error('index corrupt'); } };
      expect((await run([broken])).report[0]).toMatchObject({ missed: checks.length, inconclusive: 0, correctness: 0 });
      const unavailable: KnowledgeSource = { id: 'documents', search: async () => { throw new SourceUnavailable('model down'); } };
      expect((await run([unavailable])).report[0]).toMatchObject({ missed: 0, inconclusive: checks.length, correctness: null });
    } finally { await close(w.app); }
  }, 120_000);

  it('shows the cost first, runs only when asked from the page on this computer, keeps the run, and refuses a run over the budget', async () => {
    const w = await world({ ACC_REMOTE_HOSTS: PHONE_HOST, ACC_REMOTE_USERS: 'alice@example.com', ACC_REMOTE_FULL: '1' });
    try {
      const before = (await w.app.json<EvalOverview>('/api/knowledge/evaluation')).body;
      const headings = generateChecks(w.projects, [], 100).filter((c) => c.from.startsWith('heading'));
      expect(before.runs).toEqual([]);
      expect(before.running).toBe(false);
      expect(before.estimate).toMatchObject({ withinBudget: true, budgetUsd: w.app.config.evalBudgetUsd, usdPerMillion: w.app.config.evalEmbedUsdPerM });
      expect(before.estimate.modelCalls).toBe(headings.length * 2);
      expect(before.estimate.usd).toBeGreaterThan(0);

      const phone = await w.app.request('/api/knowledge/evaluation', { method: 'POST', headers: { host: PHONE_HOST, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' } });
      expect(phone.status).toBe(403);
      expect(((await phone.json()) as { error: string }).error).toMatch(/only on this computer/);
      expect((await w.app.json<EvalOverview>('/api/knowledge/evaluation')).body.runs).toEqual([]);
      const reply = await w.app.json<EvalRun>('/api/knowledge/evaluation', { method: 'POST' });
      expect(reply.status).toBe(200);
      expect(reply.body.report.map((r) => r.sourceId)).toEqual(expect.arrayContaining(['knowledge-index', 'documents', 'graph']));
      const after = (await w.app.json<EvalOverview>('/api/knowledge/evaluation')).body;
      expect(after.runs).toHaveLength(1);
      expect(after.runs[0]).toMatchObject({ runId: reply.body.runId, checks: reply.body.checks });
      expect([...after.runs[0].report].sort((a, b) => `${a.route}/${a.sourceId}`.localeCompare(`${b.route}/${b.sourceId}`))).toEqual([...reply.body.report].sort((a, b) => `${a.route}/${a.sourceId}`.localeCompare(`${b.route}/${b.sourceId}`)));
      expect(JSON.stringify(after.runs)).not.toContain('What do my notes say');
    } finally { await close(w.app); }

    const poor = await world({ ACC_EVAL_BUDGET_USD: '0' });
    try {
      const shown = (await poor.app.json<EvalOverview>('/api/knowledge/evaluation')).body;
      expect(shown.estimate.withinBudget).toBe(false);
      const refused = await poor.app.json<{ error: string }>('/api/knowledge/evaluation', { method: 'POST' });
      expect(refused.status).toBe(409);
      expect(refused.body.error).toContain('ACC_EVAL_BUDGET_USD');
      expect((await poor.app.json<EvalOverview>('/api/knowledge/evaluation')).body.runs).toEqual([]);
    } finally { await close(poor.app); }
  }, 180_000);

  it('estimates only the embedding calls, from the checks a meaning-search store gets', () => {
    const checks = [
      { id: 'a', question: '12345678', expected: ['x'], from: 'heading:a.md#A b' },
      { id: 'b', question: '1234', expected: ['x'], from: 'library:react' },
      { id: 'c', question: '1234', expected: ['x'], from: 'decision:p:d.md' },
    ];
    expect(estimateRun(checks, ['knowledge-index', 'documents', 'graph'], { charsPerToken: 4, usdPerMillion: 1_000_000, budgetUsd: 4 })).toEqual({ checks: 3, modelCalls: 2, tokens: 4, usd: 4, usdPerMillion: 1_000_000, budgetUsd: 4, withinBudget: true });
    expect(estimateRun(checks, ['documents'], { charsPerToken: 4, usdPerMillion: 1_000_000, budgetUsd: 1 })).toMatchObject({ modelCalls: 1, tokens: 2, withinBudget: false });
  });

});
