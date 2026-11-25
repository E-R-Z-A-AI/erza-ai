// What ERZA itself spends at rest and under work: starts a real server on a temporary data folder and port, registers
// synthetic projects, and reads the process's CPU, memory, disk reads and internal work counters (ACC_PERF_METRICS).
// No model is paid for: Ask ERZA talks to a local stub chat model.
// Run: node scripts/perf-bench.ts [--scenarios idle,ui,search,ask,concurrent,load] [--runs 3] [--json out.json]
// Settings (environment): PERF_FIXTURES, PERF_PROJECTS, PERF_FILES, PERF_RUNS, PERF_SETTLE_S, PERF_IDLE_S, PERF_SEARCHES,
// PERF_ASKS, PERF_CONCURRENCY, PERF_LOAD_S, PERF_STUB_MS, PERF_REAL_PROJECTS (folders copied read-only, ';'-separated),
// PERF_SERVER_ENV (JSON of extra ACC_* settings for the server), PERF_CHECKOUT (another ERZA working copy to measure).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { launchServer, type ServerProcess } from '../tests/support/server-process.ts';

const env = process.env;
const num = (name: string, fallback: number) => (env[name] ? Number(env[name]) : fallback);
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const S = {
  fixtures: env.PERF_FIXTURES ?? 'D:/app-perf-fixtures',
  projects: num('PERF_PROJECTS', 5),
  files: num('PERF_FILES', 2000),
  runs: Number(arg('runs') ?? num('PERF_RUNS', 3)),
  settleS: num('PERF_SETTLE_S', 20),
  idleS: num('PERF_IDLE_S', 60),
  searches: num('PERF_SEARCHES', 10),
  asks: num('PERF_ASKS', 5),
  concurrency: num('PERF_CONCURRENCY', 8),
  loadS: num('PERF_LOAD_S', 60),
  stubMs: num('PERF_STUB_MS', 0),
  real: (env.PERF_REAL_PROJECTS ?? '').split(';').map((p) => p.trim()).filter(Boolean),
  serverEnv: JSON.parse(env.PERF_SERVER_ENV ?? '{}') as Record<string, string>,
  checkout: env.PERF_CHECKOUT ? path.resolve(env.PERF_CHECKOUT) : path.resolve(import.meta.dirname, '..'),
  scenarios: (arg('scenarios') ?? 'idle,ui,search,ask,concurrent').split(','),
  reuseWaitMs: num('PERF_REUSE_WAIT_MS', 6_000),
  homePollMs: 5_000,
  slowPollMs: 15_000,
};
const SKIP_COPY = new Set(['node_modules', '.git', 'dist', 'build', 'bin', 'obj', '.venv', 'venv', '__pycache__']);
const WORDS = ['ledger', 'invoice', 'gateway', 'tenant', 'catalog', 'payment', 'shipment', 'warehouse', 'report', 'session', 'approval', 'schedule', 'billing', 'customer', 'inventory', 'pricing'];
const QUERIES = ['invoice gateway', 'how is billing reported', 'warehouse shipment', 'tenant approval flow', 'pricing catalog', 'where is the payment ledger'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const p95 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] : NaN; };
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

function git(cwd: string, args: string[]) { execFileSync('git', ['-c', 'user.name=perf', '-c', 'user.email=perf@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'ignore' }); }

// Same seed, same tree: a fixture is generated once per size and reused.
function synthetic(i: number): string {
  const dir = path.join(S.fixtures, `p${i}-${S.files}`);
  if (fs.existsSync(path.join(dir, '.perf-ready'))) return dir;
  fs.rmSync(dir, { recursive: true, force: true });
  for (let f = 0; f < S.files; f++) {
    const w = (k: number) => WORDS[(i * 7 + f * 3 + k) % WORDS.length];
    const rel = f % 10 === 0 ? `docs/part${f % 7}/note-${f}.md` : `src/mod${f % 23}/sub${f % 5}/file${f}.ts`;
    const body = rel.endsWith('.md')
      ? `# ${w(0)} ${w(1)} note ${f}\n\nThe ${w(2)} feeds the ${w(3)} for project ${i}. See ${w(4)} and ${w(5)}.\n`
      : `export function ${w(0)}${f}(input: number): number {\n  // ${w(1)} ${w(2)} handling\n  return input * ${f % 13} + ${i};\n}\nexport const ${w(3)}Name${f} = '${w(4)} ${w(5)}';\n`;
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  fs.writeFileSync(path.join(dir, 'README.md'), `# Perf project ${i}\n\nA synthetic project with ${S.files} files about ${WORDS[i % WORDS.length]}.\n`);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: `perf-${i}`, devDependencies: { typescript: '5.0.0' } }));
  fs.writeFileSync(path.join(dir, '.gitignore'), '.perf-ready\n');
  git(dir, ['init', '-q']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'fixture']);
  fs.writeFileSync(path.join(dir, '.perf-ready'), '');
  return dir;
}

// A real folder is never opened for writing: it is copied (without dependencies and build output) and the copy is used.
function copied(source: string, n: number): string {
  const dir = path.join(S.fixtures, `real${n}-${path.basename(source)}`);
  if (fs.existsSync(path.join(dir, '.perf-ready'))) return dir;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(source, dir, { recursive: true, filter: (src) => !SKIP_COPY.has(path.basename(src)) });
  fs.writeFileSync(path.join(dir, '.perf-ready'), '');
  return dir;
}

interface Snapshot { at: number; cpuMs: number; rss: number; counters: Record<string, number>; readBytes: number | null }

function osReadBytes(pid: number): number | null {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ReadTransferCount`], { encoding: 'utf8', windowsHide: true });
      return Number(out.trim());
    }
    const io = fs.readFileSync(`/proc/${pid}/io`, 'utf8');
    return Number(/read_bytes:\s*(\d+)/.exec(io)?.[1] ?? NaN);
  } catch { return null; }
}

async function snap(server: ServerProcess): Promise<Snapshot> {
  const { body } = await server.api<{ cpu: { user: number; system: number }; memory: { rss: number }; counters: Record<string, number> }>('/api/debug/perf');
  return { at: performance.now(), cpuMs: (body.cpu.user + body.cpu.system) / 1000, rss: body.memory.rss, counters: body.counters, readBytes: osReadBytes(server.pid) };
}

interface Window { seconds: number; cpuPct: number; readMBPerMin: number | null; rssMB: number; counters: Record<string, number> }
function diff(a: Snapshot, b: Snapshot): Window {
  const seconds = (b.at - a.at) / 1000;
  const counters: Record<string, number> = {};
  for (const k of new Set([...Object.keys(a.counters), ...Object.keys(b.counters)])) { const d = (b.counters[k] ?? 0) - (a.counters[k] ?? 0); if (d) counters[k] = d; }
  // The snapshot's own request and PowerShell call are in the window too; they are the same in every run.
  return { seconds: round(seconds), cpuPct: round(((b.cpuMs - a.cpuMs) / (seconds * 1000)) * 100, 2), readMBPerMin: a.readBytes === null || b.readBytes === null ? null : round(((b.readBytes - a.readBytes) / 1e6) * (60 / seconds), 2), rssMB: round(b.rss / 1e6), counters };
}

async function window(server: ServerProcess, seconds: number, during?: (until: number) => Promise<unknown>): Promise<Window> {
  const a = await snap(server);
  const until = Date.now() + seconds * 1000;
  await Promise.all([sleep(seconds * 1000), during?.(until)]);
  return diff(a, await snap(server));
}

// What an open Home tab asks for, at the page's own intervals.
async function uiPoll(server: ServerProcess, until: number): Promise<void> {
  let next = 0;
  while (Date.now() < until) {
    const slow = next % Math.round(S.slowPollMs / S.homePollMs) === 0;
    await Promise.all([server.api('/api/home'), server.api('/api/sessions'), ...(slow ? [server.api('/api/inbox'), server.api('/api/schedules'), server.api('/api/home/extras'), server.api('/api/projects')] : [])]);
    next++;
    await sleep(Math.min(S.homePollMs, Math.max(0, until - Date.now())));
  }
}

async function timed<T>(run: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t = performance.now();
  const value = await run();
  return { ms: performance.now() - t, value };
}

const search = (server: ServerProcess, id: string, q: string) => timed(() => server.api(`/api/projects/${id}/knowledge/search?q=${encodeURIComponent(q)}&limit=10`));

interface Stub { requests: { at: number; kind: string }[]; url: string; close: () => Promise<void> }
// An OpenAI-compatible chat endpoint answering at once (or after PERF_STUB_MS), so what is timed is ERZA's own work.
async function stubModel(): Promise<Stub> {
  const requests: Stub['requests'] = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const messages = (JSON.parse(raw || '{}').messages ?? []) as { role: string; content?: unknown }[];
    const system = String(messages.find((m) => m.role === 'system')?.content ?? '');
    const kind = system.startsWith('You route one request') ? 'route' : system.includes('quick assistant') ? 'answer' : 'other';
    requests.push({ at: performance.now(), kind });
    if (S.stubMs) await sleep(S.stubMs);
    const content = kind === 'route' ? JSON.stringify({ route: 'answer', target: 'none', confidence: 0.9, reason: 'a question' })
      : kind === 'answer' ? JSON.stringify({ answer: 'Stub answer.', sources: ['none'] }) : '';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'stub', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { requests, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

async function ask(server: ServerProcess, stub: Stub, text: string): Promise<{ totalMs: number; toRouteMs: number | null; toAnswerCallMs: number | null; status: number }> {
  const start = performance.now();
  const from = stub.requests.length;
  const { status, body } = await server.api("/api/assistant/route", { method: "POST", body: { text } });
  if (env.PERF_DEBUG) console.error(JSON.stringify(body).slice(0, 600));
  const totalMs = performance.now() - start;
  const mine = stub.requests.slice(from);
  const route = mine.find((r) => r.kind === 'route');
  const answer = mine.find((r) => r.kind === 'answer');
  return { totalMs, toRouteMs: route ? route.at - start : null, toAnswerCallMs: answer ? answer.at - start : null, status };
}

async function waitIndexed(server: ServerProcess, ids: string[]): Promise<void> {
  for (const id of ids) {
    const { status } = await server.api(`/api/projects/${id}/knowledge/reindex`, { method: 'POST', body: {} });
    if (status !== 200) throw new Error(`reindex ${id}: ${status}`);
  }
}

async function oneRun(run: number, folders: string[], stub: Stub): Promise<Record<string, unknown>> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-perf-'));
  const server = await launchServer(dataDir, {
    // As the live app runs: indexing, graph, the update check and folder watching on (the unit-test harness turns watching off).
    ACC_PERF_METRICS: '1', ACC_KNOWLEDGE_AUTO_INDEX: '1', ACC_GRAPH: '1', ACC_UPDATE_CHECK_MS: '60000', ACC_ARTIFACT_WATCH: '1', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1,localhost',
    ACC_MODEL_CHAT_ADAPTER: 'openai-compatible', ACC_MODEL_CHAT_URL: stub.url, ACC_MODEL_CHAT_MODEL: 'stub', ...S.serverEnv,
  }, 120_000, S.checkout);
  const result: Record<string, unknown> = { run };
  try {
    await server.ready();
    const ids: string[] = [];
    for (const folder of folders) {
      const { status, body } = await server.api<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: folder, kind: 'software' } });
      if (status >= 300) throw new Error(`register ${folder}: ${status} ${JSON.stringify(body)}`);
      ids.push(body.project.id);
    }
    const indexStart = performance.now();
    await waitIndexed(server, ids);
    result.indexAllMs = Math.round(performance.now() - indexStart);
    await sleep(S.settleS * 1000);
    if (S.scenarios.includes('idle')) result.idle = await window(server, S.idleS);
    if (S.scenarios.includes('ui')) result.ui = await window(server, S.idleS, (until) => uiPoll(server, until));
    if (S.scenarios.includes('search')) {
      const ms: number[] = [];
      result.search = { ...(await window(server, 0, async () => {
        for (const id of ids) for (let k = 0; k < S.searches; k++) ms.push((await search(server, id, QUERIES[k % QUERIES.length])).ms);
      })), medianMs: round(median(ms)), p95Ms: round(p95(ms)), count: ms.length };
    }
    if (S.scenarios.includes('ask')) {
      const asks: Awaited<ReturnType<typeof ask>>[] = [];
      const w = await window(server, 0, async () => { for (let k = 0; k < S.asks; k++) asks.push(await ask(server, stub, k % 2 ? 'Which of my projects use TypeScript?' : `What does the ${WORDS[k % WORDS.length]} code do?`)); });
      result.ask = { ...w, totalMedianMs: round(median(asks.map((a) => a.totalMs))), toRouteMedianMs: round(median(asks.flatMap((a) => (a.toRouteMs === null ? [] : [a.toRouteMs])))), toAnswerCallMedianMs: round(median(asks.flatMap((a) => (a.toAnswerCallMs === null ? [] : [a.toAnswerCallMs])))), statuses: [...new Set(asks.map((a) => a.status))] };
    }
    if (S.scenarios.includes('concurrent')) {
      // One file changed first, and past the scan reuse window, so the concurrent searches find a sync to do and must share it.
      await sleep(S.reuseWaitMs);
      fs.appendFileSync(path.join(folders[0], 'README.md'), `\nconcurrent ${run} ${Date.now()}\n`);
      const ms: number[] = [];
      const w = await window(server, 0, () => Promise.all(Array.from({ length: S.concurrency }, async (_, k) => ms.push((await search(server, ids[0], QUERIES[k % QUERIES.length])).ms))));
      const asks: number[] = [];
      const wa = await window(server, 0, () => Promise.all(Array.from({ length: S.concurrency }, async () => asks.push((await ask(server, stub, 'Which of my projects use TypeScript?')).totalMs))));
      result.concurrent = { searches: { ...w, medianMs: round(median(ms)), maxMs: round(Math.max(...ms)) }, asks: { ...wa, medianMs: round(median(asks)), maxMs: round(Math.max(...asks)) } };
    }
    if (S.scenarios.includes('load')) result.load = await load(server, stub, ids, folders);
    result.settledIdle = S.scenarios.includes('idle') ? await window(server, Math.min(S.idleS, 30)) : undefined;
  } finally {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
  return result;
}

// Everything at once: a session writing files in one project, a folder re-read in the background, the Home tab
// polling, and the person asking and searching; the person's latencies are what count.
async function load(server: ServerProcess, stub: Stub, ids: string[], folders: string[]): Promise<Record<string, unknown>> {
  const searches: number[] = [];
  const asks: number[] = [];
  let written = 0;
  const w = await window(server, S.loadS, async (until) => {
    const writer = (async () => { while (Date.now() < until) { fs.writeFileSync(path.join(folders[1 % folders.length], 'src', `session-out-${written % 20}.ts`), `export const out${written} = ${written};\n`); written++; await sleep(500); } })();
    const reindex = server.api(`/api/projects/${ids[ids.length - 1]}/knowledge/reindex`, { method: 'POST', body: {} });
    const person = (async () => { let k = 0; while (Date.now() < until) { searches.push((await search(server, ids[k % ids.length], QUERIES[k % QUERIES.length])).ms); if (k % 3 === 0) asks.push((await ask(server, stub, 'Which of my projects use TypeScript?')).totalMs); k++; } })();
    const crowd = Promise.all(Array.from({ length: Math.max(1, S.concurrency / 2) }, async (_, c) => { let k = c; while (Date.now() < until) { searches.push((await search(server, ids[k % ids.length], QUERIES[k % QUERIES.length])).ms); k++; } }));
    await Promise.all([writer, reindex, person, crowd, uiPoll(server, until)]);
  });
  return { ...w, searchMedianMs: round(median(searches)), searchP95Ms: round(p95(searches)), searches: searches.length, askMedianMs: round(median(asks)), askP95Ms: round(p95(asks)), asks: asks.length, filesWritten: written };
}

function summary(runs: Record<string, unknown>[]): Record<string, unknown> {
  const pick = (get: (r: any) => number | null | undefined) => { const xs = runs.map(get).filter((x): x is number => typeof x === 'number' && Number.isFinite(x)); return xs.length ? round(median(xs), 2) : null; };
  return {
    idleCpuPct: pick((r) => r.idle?.cpuPct), idleReadMBPerMin: pick((r) => r.idle?.readMBPerMin), idleWalks: pick((r) => r.idle?.counters?.['artifact-walk'] ?? 0), idleGitReads: pick((r) => r.idle?.counters?.['git-read'] ?? 0), idleSpawns: pick((r) => r.idle?.counters?.['process-spawn'] ?? 0), rssMB: pick((r) => r.idle?.rssMB),
    settledIdleCpuPct: pick((r) => r.settledIdle?.cpuPct),
    uiCpuPct: pick((r) => r.ui?.cpuPct), uiReadMBPerMin: pick((r) => r.ui?.readMBPerMin), uiGitReads: pick((r) => r.ui?.counters?.['git-read'] ?? 0), uiSpawns: pick((r) => r.ui?.counters?.['process-spawn'] ?? 0), uiWalks: pick((r) => r.ui?.counters?.['artifact-walk'] ?? 0),
    searchMedianMs: pick((r) => r.search?.medianMs), searchP95Ms: pick((r) => r.search?.p95Ms), searchWalks: pick((r) => r.search?.counters?.['artifact-walk'] ?? 0), searchStateReads: pick((r) => r.search?.counters?.['index-state'] ?? 0), searches: pick((r) => r.search?.count),
    askTotalMedianMs: pick((r) => r.ask?.totalMedianMs), askToRouteMedianMs: pick((r) => r.ask?.toRouteMedianMs), askToAnswerCallMedianMs: pick((r) => r.ask?.toAnswerCallMedianMs), askWalks: pick((r) => r.ask?.counters?.['artifact-walk'] ?? 0), askGitReads: pick((r) => r.ask?.counters?.['git-read'] ?? 0),
    concurrentSearchWalks: pick((r) => r.concurrent?.searches?.counters?.['artifact-walk'] ?? 0), concurrentSyncPasses: pick((r) => r.concurrent?.searches?.counters?.['sync-pass'] ?? 0), concurrentSearchMedianMs: pick((r) => r.concurrent?.searches?.medianMs), concurrentAskMedianMs: pick((r) => r.concurrent?.asks?.medianMs),
    loadCpuPct: pick((r) => r.load?.cpuPct), loadSearchMedianMs: pick((r) => r.load?.searchMedianMs), loadSearchP95Ms: pick((r) => r.load?.searchP95Ms), loadAskMedianMs: pick((r) => r.load?.askMedianMs), loadAskP95Ms: pick((r) => r.load?.askP95Ms), loadWalks: pick((r) => r.load?.counters?.['artifact-walk'] ?? 0),
    indexAllMs: pick((r) => r.indexAllMs),
  };
}

const folders = [...Array.from({ length: S.projects }, (_, i) => synthetic(i)), ...S.real.map((p, n) => copied(p, n))];
const stub = await stubModel();
const runs: Record<string, unknown>[] = [];
try {
  for (let r = 0; r < S.runs; r++) { runs.push(await oneRun(r, folders, stub)); console.error(`run ${r + 1}/${S.runs} done`); }
} finally { await stub.close(); }
const report = { settings: { ...S, serverEnv: Object.keys(S.serverEnv), real: S.real.length, commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: S.checkout, encoding: 'utf8' }).trim(), cpus: os.cpus().length, platform: process.platform }, summary: summary(runs), runs };
const out = arg('json');
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary, null, 2));
