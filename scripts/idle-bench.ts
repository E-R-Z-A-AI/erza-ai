// Idle CPU of a real ERZA server with fakes standing in for live credentials: a paired Telegram bot (long poll stub),
// an RSS service connection with a listening workflow, an inbox-trigger workflow, a notification address, and git projects.
// Run: node scripts/idle-bench.ts [--listeners yes|no|both] [--runs 3] [--idle 120] [--settle 20] [--profile] [--checkout path]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { launchServer, type ServerProcess } from '../tests/support/server-process.ts';

const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const runs = Number(arg('runs', '3'));
const idleS = Number(arg('idle', '120'));
const settleS = Number(arg('settle', '20'));
const profile = process.argv.includes('--profile');
const checkout = path.resolve(arg('checkout', path.resolve(import.meta.dirname, '..')));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

const RSS = '<?xml version="1.0"?><rss version="2.0"><channel><title>t</title><item><guid>a</guid><link>http://x/a</link></item></channel></rss>';
const hits: Record<string, number> = {};

function stub(): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    const route = (req.url ?? '').includes('/bot') ? (req.url ?? '').split('/').pop() ?? '' : req.url ?? '';
    hits[route] = (hits[route] ?? 0) + 1;
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (route === 'getMe') { res.end(JSON.stringify({ ok: true, result: { username: 'bench_bot' } })); return; }
      if (route === 'getUpdates') {
        const seconds = (JSON.parse(body || '{}') as { timeout?: number }).timeout ?? 0;
        setTimeout(() => res.end(JSON.stringify({ ok: true, result: [] })), seconds * 1000);
        return;
      }
      if (route === '/feed.xml') { res.setHeader('content-type', 'application/rss+xml'); res.end(RSS); return; }
      res.end('ok');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() })));
}

function repo(dir: string, i: number): void {
  fs.mkdirSync(dir, { recursive: true });
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=b', '-c', 'user.email=b@example.invalid', ...a], { cwd: dir, stdio: 'ignore' });
  g('init', '-q');
  fs.writeFileSync(path.join(dir, 'README.md'), `# bench ${i}\n`);
  g('add', '-A'); g('commit', '-q', '-m', 'first');
}

const flow = (type: string, config: unknown) => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 'start',
  nodes: [{ id: 'start', type, config }, { id: 'end', type: 'flow.end', config: {} }], edges: [{ from: 'start', fromPort: 'next', to: 'end', toPort: 'in' }],
});

async function publishFlow(s: ServerProcess, name: string, def: unknown): Promise<void> {
  const made = await s.api<{ workflow: { id: string }; draft: { revision: number } }>('/api/workflows', { method: 'POST', body: { name } });
  const id = made.body.workflow.id;
  const saved = await s.api(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.body.draft.revision, definition: def } });
  if (saved.status !== 200) throw new Error(`draft: ${JSON.stringify(saved.body)}`);
  const pub = await s.api<{ approval?: string; version: { id: string }; manifestHash?: string }>(`/api/workflows/${id}/publish`, { method: 'POST', body: {} });
  if (pub.status !== 200) throw new Error(`publish: ${JSON.stringify(pub.body)}`);
  if (pub.body.approval === 'required') await s.api(`/api/workflows/${id}/versions/${pub.body.version.id}/approve`, { method: 'POST', body: { manifestHash: pub.body.manifestHash } });
}

async function cpu(s: ServerProcess): Promise<{ ms: number; counters: Record<string, number> }> {
  const { body } = await s.api<{ cpu: { user: number; system: number }; counters: Record<string, number> }>('/api/debug/perf');
  return { ms: (body.cpu.user + body.cpu.system) / 1000, counters: body.counters };
}

async function one(n: number, tg: { url: string }, withListeners: boolean): Promise<{ cpuPct: number; counters: Record<string, number>; hits: Record<string, number> }> {
  const dataDir = fs.mkdtempSync(path.join(process.env.TEMP ?? os.tmpdir(), 'erza-idle2-'));
  const folders = Array.from({ length: Number(arg('projects', '12')) }, (_, i) => { const d = path.join(dataDir, '..', `erza-idle2-proj-${process.pid}-${n}-${i}`); repo(d, i); return d; });
  const prof = path.join(dataDir, 'prof');
  const server = await launchServer(dataDir, {
    ACC_PERF_METRICS: '1', ACC_ARTIFACT_WATCH: '1', ACC_ARTIFACT_WATCH_MAX: arg('watch-max', '2'), ACC_KNOWLEDGE_AUTO_INDEX: '1', ACC_GRAPH: '1', ACC_UPDATE_CHECK_MS: '60000',
    ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1,localhost', ACC_APPROVAL_CHANNEL_API_URL: tg.url, ACC_NOTIFY_URL: `${tg.url}/notify`,
    ...(profile ? { NODE_OPTIONS: `--cpu-prof --cpu-prof-dir=${prof}` } : {}),
  }, 120_000, checkout);
  try {
    await server.ready();
    for (const folder of folders) await server.api('/api/projects', { method: 'POST', body: { path: folder, kind: 'software' } });
    const tok = await server.api('/api/approval-channels/telegram/token', { method: 'PUT', body: { token: '123456789:AAbenchbenchbenchbenchbenchbench' } });
    if (tok.status !== 200) throw new Error(`token: ${JSON.stringify(tok.body)}`);
    fs.writeFileSync(path.join(dataDir, 'approval-telegram.json'), JSON.stringify({ paired: { chatId: '1', userId: '1', at: new Date().toISOString() } }));
    await server.api('/api/connections/apps/rss', { method: 'DELETE' }).catch(() => {});
    if (withListeners) {
      await publishFlow(server, 'on-inbox', flow('trigger.inbox', { kinds: ['health'] }));
      const c = await server.api<{ connection: { id: string } }>('/api/connections', { method: 'POST', body: { service: 'rss', name: 'feed', settings: { origin: tg.url, feed_path: 'feed.xml' } } });
      if (c.status !== 201) throw new Error(`connection: ${JSON.stringify(c.body)}`);
      await publishFlow(server, 'on-rss', flow('trigger.service', { connection: c.body.connection.id, service: 'rss', trigger: 'new-rss-item' }));
    }
    await sleep(settleS * 1000);
    for (const k of Object.keys(hits)) hits[k] = 0;
    const a = await cpu(server);
    await sleep(idleS * 1000);
    const b = await cpu(server);
    const counters: Record<string, number> = {};
    for (const k of new Set([...Object.keys(a.counters), ...Object.keys(b.counters)])) { const d = (b.counters[k] ?? 0) - (a.counters[k] ?? 0); if (d) counters[k] = d; }
    const result = { cpuPct: Math.round(((b.ms - a.ms) / (idleS * 1000)) * 10000) / 100, counters, hits: { ...hits } };
    if (profile) { await server.stop(); console.error(`profiles in ${prof}`); }
    return result;
  } finally {
    await server.stop();
    if (!profile) fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
    for (const f of folders) fs.rmSync(f, { recursive: true, force: true, maxRetries: 5 });
  }
}

const tg = await stub();
const out = [];
const modes = arg('listeners', 'both');
for (const withListeners of modes === 'both' ? [false, true] : [modes === 'yes']) {
  const rs = [];
  for (let i = 0; i < runs; i++) rs.push(await one(i, tg, withListeners));
  const row = { listeners: withListeners, cpuPct: rs.map((r) => r.cpuPct), medianCpuPct: median(rs.map((r) => r.cpuPct)), counters: rs[0].counters, hitsPerRun: rs[0].hits };
  console.log(JSON.stringify(row));
  out.push(row);
}
tg.close();
process.exit(0);
