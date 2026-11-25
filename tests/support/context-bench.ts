// The context benchmark: which retrieval strategy finds the files a change touched. Free, local, deterministic.
// node tests/support/context-bench.ts --repo erza=../erza [--repo ...] [--mode honest|head] [--commits 300] [--max-files 8] [--out file.json]
//   honest (default): each question asked at its commit's parent, file names stripped; [--arms words,words+embeddings] [--arms-file f.json]
//     [--arm name:KEY=VALUE,KEY=VALUE] [--embeddings erza,kit] [--floor: also ask each case another commit's question]
//   head: the old method (index at HEAD, question as written) with graph and kit arms; [--embeddings erza,kit]
// Not part of vitest. Indexes into a temp data folder; reads the repositories, never writes them.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ArtifactIndex } from '../../server/src/features/artifacts/index.ts';
import type { Graph } from '../../server/src/features/knowledge/map/graph.ts';
import { KnowledgeMap } from '../../server/src/features/knowledge/map/service.ts';
import { type ExpandOptions, expander } from '../../server/src/features/knowledge/retrieval/expand.ts';
import { KnowledgeSearch, type SearchOptions } from '../../server/src/features/knowledge/search/service.ts';
import { IndexStore } from '../../server/src/features/knowledge/search/store.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { kitRouter } from './context-bench-kit.ts';
import { LIMIT, NO_MODELS, OLLAMA, resolveArms, timed } from './context-bench-arms.ts';
import { runHonest } from './context-bench-honest.ts';
import { type Arm, fmt, score as plainScore, type Score } from './context-bench-score.ts';
import { type Case, casesFromHistory, splitByDate } from './context-bench-truth.ts';

const FAST_THRESHOLDS = [2, 1, 0.75, 0.5];
const GRID: ExpandOptions[] = [3, 5, 10].flatMap((seeds) => [1, 2].flatMap((depth) => [0.1, 0.2, 0.3, 0.5, 0.7].flatMap((decay) => [10, 30, 100, 100_000].map((maxDegree) => ({ seeds, depth, decay, maxDegree })))));

function trackedCopy(repo: string, into: string): void {
  const files = execFileSync('git', ['-C', repo, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\0').filter(Boolean);
  for (const f of files) {
    const from = path.join(repo, f);
    if (!fs.existsSync(from) || !fs.statSync(from).isFile()) continue;
    fs.mkdirSync(path.dirname(path.join(into, f)), { recursive: true });
    fs.copyFileSync(from, path.join(into, f));
  }
}

const sizeIn = (root: string) => (f: string): number => { try { return fs.statSync(path.join(root, f)).size; } catch { return 0; } };
const best = <T>(items: T[], value: (t: T) => number) => items.reduce((a, b) => (value(b) > value(a) ? b : a));

interface Prepared {
  label: string; repo: string; project: { id: string; path: string }; dataDir: string; lex: KnowledgeSearch; sem: KnowledgeSearch | null; graph: Graph;
  files: number; cases: Case[]; tuning: Case[]; heldOut: Case[]; A: Arm; A2: Arm | null; K: Arm | null; fires: Map<number, Set<string>>;
  build: Record<string, unknown>;
}

async function prepare(label: string, repo: string, opts: { embeddings: boolean; commits: number; maxFiles: number }): Promise<Prepared> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `acc-ctxbench-${label}-`));
  // The tracked files only: a working tree also holds logs, data dumps and build output that no commit touches.
  const corpus = path.join(dataDir, 'corpus');
  trackedCopy(repo, corpus);
  const config = loadConfig({ ACC_DATA_DIR: dataDir, ACC_ARTIFACT_SCAN_LIMIT: '1000000', ACC_ARTIFACT_DEPTH: '40', ACC_MODEL_CALLS_PER_DAY: '100000000', ACC_MODEL_TIMEOUT_MS: '600000', ACC_KNOWLEDGE_EMBED_TIMEOUT_MS: '600000', ...(opts.embeddings ? OLLAMA : {}) });
  const artifacts = new ArtifactIndex(config);
  const project = { id: label, path: corpus };
  const lex = new KnowledgeSearch(config, artifacts, NO_MODELS);
  const sem = opts.embeddings ? new KnowledgeSearch(config, artifacts, new ModelServices(config, new Store(dataDir), () => {})) : null;
  const map = new KnowledgeMap(config, lex);

  let t = performance.now();
  await (sem ?? lex).reindex(project);
  const indexMs = performance.now() - t;
  t = performance.now();
  if (sem) await sem.idle(project.id);
  const embedMs = performance.now() - t;
  const semantic = sem?.state(project.id).semantic;
  if (semantic?.error) throw new Error(`${label}: embedding failed: ${semantic.error}`);
  await lex.ready(project);
  t = performance.now();
  await lex.reindex(project);
  const reindexMs = performance.now() - t;
  t = performance.now();
  const graph = await map.graphOf(project);
  const graphMs = performance.now() - t;
  const edges: Record<string, number> = {};
  for (const e of graph.edges) edges[e.kind] = (edges[e.kind] ?? 0) + 1;

  const files = IndexStore.ifExists(dataDir, project.id, (s) => s.files().filter((f) => f.skip === null).map((f) => f.path)) ?? [];
  const cases = casesFromHistory(repo, corpus, opts.commits, opts.maxFiles, new Set(files));
  const { tuning, heldOut } = splitByDate(cases);
  const kit = kitRouter(corpus, files, config.fileLimitChars);
  const A: Arm = new Map();
  const A2: Arm | null = sem ? new Map() : null;
  const K: Arm | null = kit ? new Map() : null;
  const fires = new Map<number, Set<string>>(FAST_THRESHOLDS.map((x) => [x, new Set<string>()]));
  for (const s of [lex, sem]) await s?.search(project, 'warm up', LIMIT, [], {});
  for (const c of cases) {
    A.set(c.id, await timed(lex, project, c.query, { fastCoverage: 2 }));
    if (sem) A2!.set(c.id, await timed(sem, project, c.query, { fastCoverage: 2 }));
    for (const x of FAST_THRESHOLDS) if ((await lex.search(project, c.query, 1, [], { fastCoverage: x })).fastPath) fires.get(x)!.add(c.id);
    if (kit) { t = performance.now(); const k = kit(c.query, LIMIT); K!.set(c.id, { files: k.files, ms: performance.now() - t, chars: 0 }); }
  }
  const build = { indexMs, embedMs: sem ? embedMs : null, passages: lex.state(project.id).passages, graphMs, reindexMs, edges, unresolvedImports: graph.unresolvedImports };
  return { label, repo, project, dataDir, lex, sem, graph, files: files.length, cases, tuning, heldOut, A, A2, K, fires, build };
}

// Expansion depends only on the files found and the graph, so the grid is scored without searching again.
const offline = (p: Prepared, base: Arm, o: ExpandOptions): Arm => { const ex = expander(p.graph, o); return new Map([...base].map(([id, r]) => [id, { ...r, files: ex(r.files, LIMIT).map((x) => x.path) }])); };
const withFast = (p: Prepared, base: Arm, x: number): Arm => new Map([...base].map(([id, r]) => [id, p.fires.get(x)!.has(id) ? { ...p.A.get(id)!, fast: true } : { ...r, fast: false }]));
// One default for every repository: tuning cases of all repositories pooled, each case counting once.
const pooled = (ps: Prepared[], arm: (p: Prepared) => Arm | null, metric: (s: Score) => number) => {
  const scored = ps.flatMap((p) => { const a = arm(p); return a && p.tuning.length ? [{ n: p.tuning.length, v: metric(plainScore(p.tuning, a)) }] : []; });
  const n = scored.reduce((x, s) => x + s.n, 0);
  return n ? scored.reduce((x, s) => x + s.v * s.n, 0) / n : 0;
};
const r10 = (s: Score) => s.r10;
const tune = (ps: Prepared[], base: (p: Prepared) => Arm | null) => best(GRID, (o) => pooled(ps, (p) => { const b = base(p); return b && offline(p, b, o); }, r10) - o.depth * 1e-6 - o.seeds * 1e-7);
// The threshold that fires most often while pooled tuning recall@10 stays within 0.01 of never firing.
const tuneFast = (ps: Prepared[], base: (p: Prepared) => Arm) => {
  const floor = pooled(ps, base, r10) - 0.01;
  return best(FAST_THRESHOLDS, (x) => (pooled(ps, (p) => withFast(p, base(p), x), r10) >= floor ? ps.reduce((n, p) => n + p.tuning.filter((c) => p.fires.get(x)!.has(c.id)).length, 0) : -1));
};

async function finish(p: Prepared, pB: ExpandOptions, pB2: ExpandOptions, xFast: number) {
  const sc = (cases: Case[], arm: Arm) => plainScore(cases, arm, sizeIn(p.project.path));
  const run = async (s: KnowledgeSearch, options: SearchOptions): Promise<Arm> => { const arm: Arm = new Map(); for (const c of p.heldOut) arm.set(c.id, await timed(s, p.project, c.query, options)); return arm; };
  const arms: Record<string, Score> = {
    A: sc(p.heldOut, p.A),
    'B(A)': sc(p.heldOut, await run(p.lex, { fastCoverage: 2, expand: expander(p.graph, pB) })),
    'A+F': sc(p.heldOut, await run(p.lex, { fastCoverage: xFast })),
    'B(A)+F': sc(p.heldOut, await run(p.lex, { fastCoverage: xFast, expand: expander(p.graph, pB) })),
  };
  if (p.sem && p.A2) {
    arms.A2 = sc(p.heldOut, p.A2);
    arms['B(A2)'] = sc(p.heldOut, await run(p.sem, { fastCoverage: 2, expand: expander(p.graph, pB2) }));
    arms['A2+F'] = sc(p.heldOut, await run(p.sem, { fastCoverage: xFast }));
    arms['B(A2)+F'] = sc(p.heldOut, await run(p.sem, { fastCoverage: xFast, expand: expander(p.graph, pB2) }));
  }
  if (p.K) arms.K = sc(p.heldOut, p.K);
  fs.rmSync(p.dataDir, { recursive: true, force: true });
  const tuningScores: Record<string, Score> = { A: plainScore(p.tuning, p.A), 'B(A)': plainScore(p.tuning, offline(p, p.A, pB)) };
  if (p.A2) Object.assign(tuningScores, { A2: plainScore(p.tuning, p.A2), 'B(A2)': plainScore(p.tuning, offline(p, p.A2, pB2)) });
  return { label: p.label, files: p.files, cases: p.cases.length, tuning: p.tuning.length, heldOut: p.heldOut.length, build: p.build, fastFiresTuning: Object.fromEntries([...p.fires].map(([x, s]) => [x, p.tuning.filter((c) => s.has(c.id)).length])), tuningScores, arms };
}

const { values } = parseArgs({ options: { repo: { type: 'string', multiple: true }, mode: { type: 'string' }, arms: { type: 'string' }, 'arms-file': { type: 'string', multiple: true }, arm: { type: 'string', multiple: true }, embeddings: { type: 'string' }, floor: { type: 'boolean' }, commits: { type: 'string' }, 'max-files': { type: 'string' }, out: { type: 'string' } } });
const listed = (raw: string | undefined) => new Set((raw ?? '').split(',').filter(Boolean));
const embedded = listed(values.embeddings);
const repos = (values.repo ?? []).map((spec) => (spec.includes('=') ? [spec.slice(0, spec.indexOf('=')), spec.slice(spec.indexOf('=') + 1)] : [path.basename(spec), spec]) as [string, string]);
const commits = Number(values.commits ?? 300);
const maxFiles = Number(values['max-files'] ?? 8);
const mode = values.mode ?? 'honest';
if (mode !== 'honest' && mode !== 'head') throw new Error(`--mode must be honest or head, got '${mode}'`);

async function runHeadMode(): Promise<void> {
  const prepared: Prepared[] = [];
  for (const [label, repo] of repos) {
    prepared.push(await prepare(label, path.resolve(repo), { embeddings: embedded.has(label), commits, maxFiles }));
    console.log(`prepared ${label}`);
  }
  const pB = tune(prepared, (p) => p.A);
  const pB2 = prepared.some((p) => p.A2) ? tune(prepared, (p) => p.A2) : pB;
  const xFast = tuneFast(prepared, (p) => p.A2 ?? p.A);
  console.log(`\npooled tuning: B(A) ${JSON.stringify(pB)} B(A2) ${JSON.stringify(pB2)} fast coverage ${xFast}`);
  const report = [];
  for (const p of prepared) {
    const r = await finish(p, pB, pB2, xFast);
    report.push(r);
    console.log(`\n== ${r.label} (head mode: index at HEAD, question as written): ${r.files} files indexed, ${r.cases} cases (${r.tuning} tuning / ${r.heldOut} held out)`);
    console.log(`build ${JSON.stringify(r.build)}  fast fires on tuning ${JSON.stringify(r.fastFiresTuning)}`);
    for (const [arm, s] of Object.entries(r.tuningScores)) console.log(`  tuning ${arm.padEnd(9)} ${fmt(s)}`);
    for (const [arm, s] of Object.entries(r.arms)) console.log(`  held   ${arm.padEnd(9)} ${fmt(s)}`);
  }
  if (values.out) fs.writeFileSync(values.out, JSON.stringify({ mode, tuned: { B: pB, B2: pB2, fastCoverage: xFast }, repos: report }, null, 2));
}

async function runHonestMode(): Promise<void> {
  const arms = resolveArms((values.arms ?? 'words').split(',').filter(Boolean), values['arms-file'] ?? [], values.arm ?? []);
  const report = [];
  for (const [label, repo] of repos) {
    const r = await runHonest({ label, repo: path.resolve(repo), commits, maxFiles, arms, embeddings: embedded.has(label), floor: values.floor === true });
    report.push(r);
    console.log(`\n== ${r.label} (honest mode: each question asked at its commit's parent, file names stripped): ${r.candidates} candidate commits, ${r.kept} kept; skipped ${r.skipped.noIndexedFile} with no indexed existing file, ${r.skipped.tooShortAfterStrip} too short once stripped`);
    console.log(`parent checkouts: ${r.checkout.moves}, ${(r.checkout.totalMs / 1000).toFixed(1)} s in all, p50 ${r.checkout.p50Ms.toFixed(0)} ms`);
    for (const [arm, a] of Object.entries(r.arms)) {
      console.log(`  index sync ${arm}: first ${a.sync.firstMs.toFixed(0)} ms, then p50 ${a.sync.p50Ms.toFixed(0)} ms p95 ${a.sync.p95Ms.toFixed(0)} ms, ${(a.sync.totalMs / 1000).toFixed(1)} s in all`);
      console.log(`  all        ${arm.padEnd(16)} ${fmt(a.all)}`);
      console.log(`  newer half ${arm.padEnd(16)} ${fmt(a.newerHalf)}`);
      if (a.floor) console.log(`  floor      ${arm.padEnd(16)} ${fmt(a.floor)}`);
      if (a.against) console.log(`  R@3 against ${a.against.arm}: ${a.against.diff >= 0 ? '+' : ''}${a.against.diff.toFixed(3)} (95% interval ${a.against.low.toFixed(3)} to ${a.against.high.toFixed(3)})`);
    }
  }
  if (values.out) fs.writeFileSync(values.out, JSON.stringify({ mode, repos: report }, null, 2));
}

await (mode === 'head' ? runHeadMode() : runHonestMode());
