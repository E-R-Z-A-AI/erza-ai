// Measures the request paths of the Personal area against a real ERZA server on a throwaway data folder: no agent, no model.
// node scripts/measure-paths.ts [--projects 12] [--files 60] [--sessions 15] [--rounds 5] [--warm 15] [--port 4541] [--out table.md]
// Cold: the first call of a path on a freshly started server (on-disk indexes kept). Warm: the calls after it on the same server.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isolatedEnv } from '../tests/support/app.ts';
import { git, plainRepo, removeTree, tempDir } from '../tests/support/fixture.ts';
import { generateCorpus } from '../tests/support/knowledge.ts';

const { values } = parseArgs({ options: { projects: { type: 'string', default: '12' }, files: { type: 'string', default: '60' }, sessions: { type: 'string', default: '15' }, rounds: { type: 'string', default: '5' }, warm: { type: 'string', default: '15' }, port: { type: 'string', default: '4541' }, out: { type: 'string' } } });
const [PROJECTS, FILES, SESSIONS, ROUNDS, WARM] = [values.projects, values.files, values.sessions, values.rounds, values.warm].map(Number);
const PORT = Number(values.port);
const BASE = `http://127.0.0.1:${PORT}`;
const DAY = 86_400_000;
const KNOWLEDGE_QUERIES = ['budget plan', 'supplier shipping', 'invoice tax', 'unique7marker', 'campaign results'];
const SESSION_QUERIES = ['budget', 'tax invoice', 'refund rounding', 'deploy failed', 'cart totals'];

const dataDir = tempDir('measure-data');
const env = { ...isolatedEnv(dataDir), ACC_PORT: String(PORT), ACC_NO_OPEN: '1' };
const childEnv = { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: os.tmpdir(), TMP: os.tmpdir(), ...env };

async function start(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['server/src/main.ts'], { cwd: path.resolve(import.meta.dirname, '..'), env: childEnv, stdio: 'ignore' });
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error('The server exited while starting.');
    if (await call('/api/projects').then((r) => r.ok, () => false)) return child;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('The server did not start in time.');
}

const stop = (child: ChildProcess) => new Promise<void>((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', () => resolve()); child.kill(); });
const token = () => fs.readFileSync(path.join(dataDir, 'token'), 'utf8').trim();
const call = async (url: string, init: { method?: string; body?: unknown } = {}) => fetch(`${BASE}${url}`, { method: init.method ?? 'GET', headers: { 'x-acc-token': token(), ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) }, body: init.body === undefined ? undefined : JSON.stringify(init.body) });

const WORDS = 'budget plan supplier shipping invoice tax campaign results cart totals refund rounding deploy failed migration schema review customers quarter'.split(' ');
function sessionRecord(project: { id: string; name: string; path: string }, n: number) {
  const at = new Date(Date.now() - n * DAY / 3).toISOString();
  const say = (i: number) => Array.from({ length: 24 }, (_, k) => WORDS[(n * 7 + i * 3 + k * 5) % WORDS.length]).join(' ');
  const events = Array.from({ length: 14 }, (_, i) => ({ seq: i + 1, at, turn: 1, ...(i === 0 ? { kind: 'prompt', text: say(i) } : i % 4 === 3 ? { kind: 'tool', phase: 'result', toolId: 't', name: 'Read', summary: '', output: say(i) } : { kind: 'text', text: say(i) }) }));
  return { id: `m-${project.id}-${n}`, provider: 'claude', projectId: project.id, projectName: project.name, root: project.path, title: `${project.name} work ${n}`, status: 'completed', createdAt: at, updatedAt: at, providerSessionId: null, model: null, mode: 'default', turn: 1, droppedEvents: 0, events };
}

const stats = (ms: number[]) => { const s = [...ms].sort((a, b) => a - b); return { median: s[Math.floor(s.length / 2)], worst: s[s.length - 1] }; };
const timed = async (url: string, init?: { method?: string; body?: unknown }) => { const t = performance.now(); const r = await call(url, init); await r.arrayBuffer(); if (!r.ok) throw new Error(`${url} answered ${r.status}`); return performance.now() - t; };

const repos: string[] = [];
let child: ChildProcess | null = null;
try {
  child = await start();
  const projects: { id: string; name: string; path: string }[] = [];
  for (let i = 0; i < PROJECTS; i++) {
    const root = plainRepo('measure', `project-${i}`);
    generateCorpus(root, FILES, 2_000);
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'notes');
    repos.push(path.dirname(root));
    const { project } = (await (await call('/api/projects', { method: 'POST', body: { path: root } })).json()) as { project: { id: string; name: string; path: string } };
    projects.push(project);
  }
  const personalId = ((await (await call('/api/personal', { method: 'POST' })).json()) as { project: { id: string } }).project.id;
  await stop(child);
  fs.mkdirSync(path.join(dataDir, 'sessions'), { recursive: true });
  for (const p of projects) for (let n = 0; n < SESSIONS; n++) { const r = sessionRecord(p, n); fs.writeFileSync(path.join(dataDir, 'sessions', `${r.id}.json`), JSON.stringify(r)); }

  const first = projects[0].id;
  const paths: { name: string; run: (i: number) => Promise<number> }[] = [
    { name: 'GET /api/projects', run: () => timed('/api/projects') },
    { name: 'GET /api/home', run: () => timed('/api/home') },
    { name: 'GET /api/inbox', run: () => timed('/api/inbox') },
    { name: 'project card', run: () => timed(`/api/projects/${first}/card`) },
    { name: 'knowledge search', run: (i) => timed(`/api/projects/${first}/knowledge/search?q=${encodeURIComponent(KNOWLEDGE_QUERIES[i % KNOWLEDGE_QUERIES.length])}`) },
    { name: 'session search', run: (i) => timed(`/api/session-search?q=${encodeURIComponent(SESSION_QUERIES[i % SESSION_QUERIES.length])}`) },
    { name: 'list_projects tool', run: () => timed(`/api/projects/${personalId}/tools/personal/projects`, { method: 'POST', body: {} }) },
  ];

  const cold = new Map<string, number[]>();
  const warm = new Map<string, number[]>();
  const firstBuild = new Map<string, number>();
  for (let round = 0; round <= ROUNDS; round++) {
    child = await start();
    for (const p of paths) {
      const ms = await p.run(0);
      if (round === 0) firstBuild.set(p.name, ms);
      else cold.set(p.name, [...(cold.get(p.name) ?? []), ms]);
    }
    if (round > 0) for (const p of paths) for (let i = 1; i <= WARM; i++) warm.set(p.name, [...(warm.get(p.name) ?? []), await p.run(i)]);
    await stop(child);
    child = null;
  }

  const f = (n: number) => n.toFixed(1);
  const rows = paths.map((p) => { const c = stats(cold.get(p.name)!); const w = stats(warm.get(p.name)!); return `| ${p.name} | ${f(firstBuild.get(p.name)!)} | ${f(c.median)} | ${f(c.worst)} | ${f(w.median)} | ${f(w.worst)} |`; });
  const table = [
    `Machine: ${os.cpus()[0].model.trim()}, ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB, Node ${process.version}. Fixture: ${PROJECTS} git projects of ${FILES} notes each, ${SESSIONS} sessions per project. ${ROUNDS} cold samples and ${WARM * ROUNDS} warm samples per path. Times in ms.`,
    '',
    '| Path | First build | Cold median | Cold worst | Warm median | Warm worst |', '|---|---|---|---|---|---|', ...rows,
  ].join('\n');
  console.log(table);
  if (values.out) fs.writeFileSync(values.out, `${table}\n`);
} finally {
  if (child) await stop(child);
  for (const r of repos) removeTree(r);
  removeTree(dataDir);
}
