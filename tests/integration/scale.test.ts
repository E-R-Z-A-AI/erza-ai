import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArtifactsResponse, HomeResponse, McpCatalogResponse, ProjectsResponse, SessionResponse, SessionsResponse, SkillsResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { writeSkill } from '../support/library.ts';
import { scriptedProvider } from '../support/providers.ts';

// Generated workloads, far above personal use. The numbers printed are measurements on this machine, not promises;
// the limits asserted are loose on purpose and only catch a change that makes something an order of magnitude slower.
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const temp = (prefix: string) => { const d = tempDir(prefix); dirs.push(d); return d; };
const measured: string[] = [];
const REPORT = path.join(import.meta.dirname, '..', '..', '.acc-test', 'scale-measurements.txt');
afterAll(() => { fs.mkdirSync(path.dirname(REPORT), { recursive: true }); fs.writeFileSync(REPORT, `${measured.join('\n')}\n`); });

async function timed<T>(label: string, run: () => Promise<T>, budgetMs: number): Promise<T> {
  const started = performance.now();
  const value = await run();
  const ms = performance.now() - started;
  measured.push(`${label}: ${ms.toFixed(1)} ms`);
  expect(ms, label).toBeLessThan(budgetMs);
  return value;
}
const finish = (ctx: TurnContext) => ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
const ended = (app: TestApp, id: string) => waitFor(async () => { const s = (await app.json<SessionResponse>(`/api/sessions/${id}`)).body.session; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(s.status) && s; });
const LONG = 'A deliberately long name with مزيج من العربية and English to stress wrapping '.repeat(1).trim();

describe('scale: generated workloads', () => {
  it('100 projects: list and home', async () => {
    const app = makeApp({}, []);
    for (let i = 0; i < 100; i++) await app.json('/api/projects', { method: 'POST', body: { name: `${LONG} ${i}`, description: 'd'.repeat(500) } });
    const list = await timed('100 projects · GET /api/projects', () => app.json<ProjectsResponse>('/api/projects'), 2_000);
    expect(list.body.projects).toHaveLength(100);
    const home = await timed('100 projects · GET /api/home', () => app.json<HomeResponse>('/api/home'), 2_000);
    expect(home.body.projects).toHaveLength(app.config.homeListLimit);
    measured.push(`100 projects · registry file: ${(fs.statSync(path.join(app.config.dataDir, 'projects.json')).size / 1024).toFixed(0)} KB`);
  });

  it('1,000 skills: first scan, cached list, search, paging and one detail', async () => {
    const root = temp('scale-skills');
    for (let i = 0; i < 1_000; i++) writeSkill(root, `skill-${String(i).padStart(4, '0')}`, { name: `skill-${String(i).padStart(4, '0')}`, description: `Generated skill number ${i} for ${i % 7 === 0 ? 'reports' : 'analysis'} ${'x'.repeat(200)}` }, 'body '.repeat(2_000));
    const app = makeApp({ ACC_SKILL_ROOTS: root, ACC_SKILL_CACHE_MS: '600000' }, []);
    const first = await timed('1,000 skills · first scan + first page', () => app.json<SkillsResponse>('/api/skills'), 5_000);
    expect(first.body).toMatchObject({ total: 1_000, offset: 0 });
    expect(first.body.skills).toHaveLength(app.config.pageSize);
    const bytes = JSON.stringify(first.body).length;
    measured.push(`1,000 skills · first page payload: ${(bytes / 1024).toFixed(0)} KB (bodies total ${(1_000 * 10_000 / 1024 / 1024).toFixed(1)} MB on disk, none sent)`);
    expect(bytes).toBeLessThan(100_000);
    await timed('1,000 skills · cached page', () => app.json<SkillsResponse>('/api/skills?offset=950'), 300);
    const search = await timed('1,000 skills · search', () => app.json<SkillsResponse>('/api/skills?q=reports+number'), 300);
    expect(search.body.total).toBe(143);
    const detail = await timed('1,000 skills · open one', () => app.json(`/api/skills/${first.body.skills[0].id}`), 300);
    expect(detail.status).toBe(200);
  });

  it('1,000 MCP definitions: search and paging', async () => {
    const data = temp('scale-mcp');
    fs.writeFileSync(path.join(data, 'mcp-catalog.json'), JSON.stringify({ entries: Array.from({ length: 1_000 }, (_, i) => ({ id: `local:${i}`, name: `io.example/server-${i}`, title: `Server ${i}`, description: `Definition ${i} ${i % 10 === 0 ? 'database' : 'files'} ${'y'.repeat(300)}`, transports: ['http'], remoteUrl: `https://mcp${i}.example.com/mcp`, packages: [], requires: ['Authorization'], homepage: null })) }));
    const app = makeApp({}, [], data);
    const page = await timed('1,000 MCP definitions · first page', () => app.json<McpCatalogResponse>('/api/mcp/catalog'), 500);
    expect(page.body).toMatchObject({ total: 1_000, next: String(app.config.pageSize) });
    expect(page.body.entries).toHaveLength(app.config.pageSize);
    const search = await timed('1,000 MCP definitions · search', () => app.json<McpCatalogResponse>('/api/mcp/catalog?q=database'), 300);
    expect(search.body.total).toBe(100);
  });

  it('a folder of 5,000 files: listing and search', async () => {
    const app = makeApp({}, []);
    const project = (await app.json<{ project: { id: string; path: string } }>('/api/projects', { method: 'POST', body: { name: 'Many files' } })).body.project;
    for (let d = 0; d < 50; d++) {
      const dir = path.join(project.path, `folder-${d}`, 'a deeper folder with a long name');
      fs.mkdirSync(dir, { recursive: true });
      for (let f = 0; f < 100; f++) fs.writeFileSync(path.join(dir, `note-${d}-${f}.md`), 'x');
    }
    const list = await timed('5,000 files · first listing', () => app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts`), 5_000);
    expect(list.body).toMatchObject({ total: 5_000, truncated: false });
    expect(list.body.artifacts).toHaveLength(app.config.artifactListLimit);
    await timed('5,000 files · cached search', () => app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts?q=note-49-9`), 300);
  });

  it('a folder of 5,000 files with 40 sessions of 500 events: listing with origins', async () => {
    let n = 0;
    const busy = scriptedProvider('busy', async (ctx) => {
      const me = n++;
      ctx.emit({ kind: 'init', providerSessionId: `busy-${me}` });
      for (let i = 0; i < 250; i++) {
        const file = path.join(ctx.root, `folder-${(me + i) % 50}`, `note-${me}-${i}.md`);
        ctx.emit({ kind: 'tool', phase: 'call', toolId: `t${i}`, name: 'Write', summary: file, paths: [file] });
        ctx.emit({ kind: 'tool', phase: 'result', toolId: `t${i}`, name: '', summary: '', output: 'ok' });
      }
      finish(ctx);
    });
    const app = makeApp({ ACC_MAX_RUNNING_SESSIONS: '40' }, [busy]);
    const project = (await app.json<{ project: { id: string; path: string } }>('/api/projects', { method: 'POST', body: { name: 'Busy files' } })).body.project;
    for (let d = 0; d < 50; d++) {
      const dir = path.join(project.path, `folder-${d}`);
      fs.mkdirSync(dir, { recursive: true });
      for (let f = 0; f < 100; f++) fs.writeFileSync(path.join(dir, `file-${d}-${f}.md`), 'x');
    }
    const ids = await Promise.all(Array.from({ length: 40 }, async () => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'busy', prompt: 'go' } })).body.session.id));
    await Promise.all(ids.map((id) => ended(app, id)));
    const list = await timed('5,000 files + 40 sessions × 500 events · first listing', () => app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts`), 5_000);
    expect(list.body.total).toBe(5_000);
    await timed('5,000 files + 40 sessions × 500 events · cached listing', () => app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts`), 500);
    await timed('5,000 files + 40 sessions × 500 events · Home', () => app.json<HomeResponse>('/api/home'), 1_000);
  });

  it('a 30,000-event session keeps a bounded history and bounded memory', async () => {
    const flood = scriptedProvider('flood', async (ctx) => {
      ctx.emit({ kind: 'init', providerSessionId: 'flood' });
      for (let i = 0; i < 30_000; i++) ctx.emit({ kind: 'text', text: `line ${i} ${'z'.repeat(200)}` });
      finish(ctx);
    });
    const app = makeApp({ ACC_SESSION_EVENT_LIMIT: '10000' }, [flood]);
    const project = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Flood' } })).body.project;
    global.gc?.();
    const before = process.memoryUsage().heapUsed;
    const started = performance.now();
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'flood', prompt: 'go' } })).body.session.id;
    const session = await ended(app, id);
    measured.push(`30,000 events · processed in ${(performance.now() - started).toFixed(0)} ms (${Math.round(30_000 / ((performance.now() - started) / 1000)).toLocaleString()} events/s incl. polling)`);
    expect(session.events).toHaveLength(10_000);
    expect(session.droppedEvents).toBeGreaterThan(20_000);
    expect(session.events.at(-1)).toMatchObject({ kind: 'status', status: 'completed' });
    global.gc?.();
    measured.push(`30,000 events · heap growth ${((process.memoryUsage().heapUsed - before) / 1024 / 1024).toFixed(1)} MB for 10,000 kept events`);
    const summary = await timed('10,000 kept events · GET /api/sessions (summaries only)', () => app.json<SessionsResponse>('/api/sessions'), 500);
    expect(summary.body.sessions[0].eventCount).toBeGreaterThan(30_000);
    expect(JSON.stringify(summary.body).length).toBeLessThan(5_000);
    await timed('10,000 kept events · GET one session', () => app.json(`/api/sessions/${id}`), 1_000);
  });
});

describe('scale: several sessions at once', () => {
  it('keeps eight interleaved sessions apart through cancels, late events and a failure', async () => {
    const late: (() => void)[] = [];
    const gates = new Map<string, () => void>();
    const starts = new Map<string, number>();
    const worker = scriptedProvider('worker', async (ctx) => {
      const tag = ctx.prompt;
      starts.set(tag, (starts.get(tag) ?? 0) + 1);
      ctx.emit({ kind: 'init', providerSessionId: `p-${tag}` });
      for (let i = 0; i < 50; i++) { ctx.emit({ kind: 'text', text: `${tag}#${i}` }); if (i % 10 === 0) await new Promise((r) => setImmediate(r)); }
      late.push(() => ctx.emit({ kind: 'text', text: `${tag}#late` }));
      if (tag === 'fails') throw new Error('boom');
      await new Promise<void>((resolve, reject) => { gates.set(tag, resolve); ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); });
      finish(ctx);
    });
    // The worker reads its tag from the whole prompt, so the projects carry no context of their own.
    const app = makeApp({ ACC_MAX_RUNNING_SESSIONS: '8', ACC_CONTEXT_GENERAL_NOTE: '' }, [worker]);
    const projects = await Promise.all(['A', 'B'].map(async (name) => (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name } })).body.project.id));
    const tags = ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 'fails'];
    const ids = await Promise.all(tags.map(async (tag, i) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: projects[i % 2], provider: 'worker', prompt: tag } })).body.session.id));
    expect((await app.json('/api/sessions', { method: 'POST', body: { projectId: projects[0], provider: 'worker', prompt: 'ninth' } })).status).toBe(429);

    await waitFor(async () => gates.size === 7);
    for (const i of [1, 3, 5]) await app.json(`/api/sessions/${ids[i]}/cancel`, { method: 'POST' });
    for (const tag of ['s0', 's2', 's4', 's6']) gates.get(tag)!();
    const sessions = await Promise.all(ids.map((id) => ended(app, id)));
    for (const emit of late) emit();

    expect(sessions.map((s) => s.status)).toEqual(['completed', 'cancelled', 'completed', 'cancelled', 'completed', 'cancelled', 'completed', 'failed']);
    sessions.forEach((s, i) => {
      const texts = s.events.flatMap((e) => (e.kind === 'text' ? [e.text] : []));
      expect(texts, tags[i]).toEqual(Array.from({ length: 50 }, (_, n) => `${tags[i]}#${n}`));
      expect(s.projectId).toBe(projects[i % 2]);
      expect(s.providerSessionId).toBe(`p-${tags[i]}`);
      expect(s.events.map((e) => e.seq)).toEqual(s.events.map((_, n) => n + 1));
    });
    // Nothing ran twice, nothing is left running, and nothing arrived after a verdict.
    expect([...starts.values()]).toEqual(Array(8).fill(1));
    expect(app.sessions.activeCount()).toBe(0);
    const after = await Promise.all(ids.map(async (id) => (await app.json<SessionResponse>(`/api/sessions/${id}`)).body.session.events.length));
    expect(after).toEqual(sessions.map((s) => s.events.length));
    expect((await app.json<SessionsResponse>(`/api/sessions?projectId=${projects[0]}`)).body.sessions).toHaveLength(4);
    // History on disk matches memory after everything settled: a restart shows the same eight outcomes.
    const reopened = makeApp({}, [worker], app.config.dataDir);
    expect(reopened.sessions.list().map((s) => s.status).sort()).toEqual(sessions.map((s) => s.status).sort());
  });
});
