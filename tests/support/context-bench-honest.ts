import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ArtifactIndex } from '../../server/src/features/artifacts/index.ts';
import { KnowledgeSearch } from '../../server/src/features/knowledge/search/service.ts';
import { IndexStore } from '../../server/src/features/knowledge/search/store.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { type ArmSpec, LIMIT, NO_MODELS, OLLAMA, timed } from './context-bench-arms.ts';
import { ParentCheckout, parentCases, stripNamedFiles, wordCount } from './context-bench-parent.ts';
import { type Arm, charsToFirstRight, pairedInterval, quantile, recallAt, type Score, score } from './context-bench-score.ts';
import type { Case } from './context-bench-truth.ts';

export interface HonestOptions { label: string; repo: string; commits: number; maxFiles: number; arms: ArmSpec[]; embeddings: boolean; floor?: boolean }
export interface HonestReport {
  label: string; candidates: number; kept: number; skipped: { noIndexedFile: number; tooShortAfterStrip: number };
  checkout: { moves: number; totalMs: number; p50Ms: number };
  // floor: the same arm asked another commit's question, which is what always-returned files score by themselves.
  // against: recall@3 of this arm less the first arm's on the same cases, with its 95% interval.
  arms: Record<string, { sync: { firstMs: number; totalMs: number; p50Ms: number; p95Ms: number }; all: Score; newerHalf: Score; floor?: Score; against?: { arm: string; diff: number; low: number; high: number } }>;
  cases: { id: string; query: string; relevant: string[]; arms: Record<string, { rank: number | null; top: string[] }> }[];
}

const CASE_TOP = 5;

interface Live { spec: ArmSpec; dataDir: string; search: KnowledgeSearch; sem: boolean; run: Arm; floor: Arm; syncMs: number[]; warm: boolean }

// Each case is asked of the repository as it stood at the commit's parent, with the commit's own file names removed
// from the question. Arms are searched in lockstep so the checkout and the incremental index sync are paid per case.
export async function runHonest(o: HonestOptions): Promise<HonestReport> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `acc-ctxbench-honest-${o.label}-`));
  const checkout = new ParentCheckout(o.repo, path.join(scratch, 'tree'));
  const project = { id: o.label, path: checkout.dir };
  const live: Live[] = o.arms.flatMap((spec) => {
    if (spec.embeddings && !o.embeddings) { console.log(`skipping arm ${spec.name}: needs --embeddings ${o.label}`); return []; }
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `acc-ctxbench-${o.label}-${spec.name.replace(/\W/g, '')}-`));
    const config = loadConfig({ ACC_DATA_DIR: dataDir, ACC_ARTIFACT_SCAN_LIMIT: '1000000', ACC_ARTIFACT_DEPTH: '40', ACC_MODEL_CALLS_PER_DAY: '100000000', ACC_MODEL_TIMEOUT_MS: '600000', ACC_KNOWLEDGE_EMBED_TIMEOUT_MS: '600000', ...(spec.embeddings ? OLLAMA : {}), ...spec.env });
    const models = spec.embeddings ? new ModelServices(config, new Store(dataDir), () => {}) : NO_MODELS;
    return [{ spec, dataDir, search: new KnowledgeSearch(config, new ArtifactIndex(config), models), sem: !!spec.embeddings, run: new Map(), floor: new Map(), syncMs: [], warm: false }];
  });
  const candidates = parentCases(o.repo, o.commits, o.maxFiles);
  const kept: Case[] = [];
  const skipped = { noIndexedFile: 0, tooShortAfterStrip: 0 };
  const moveMs: number[] = [];
  try {
    for (const [at, c] of candidates.entries()) {
      const before = checkout.ms;
      checkout.moveTo(c.parent);
      moveMs.push(checkout.ms - before);
      for (const l of live) {
        const t = performance.now();
        await l.search.reindex(project);
        if (l.sem) { await l.search.idle(project.id); }
        l.syncMs.push(performance.now() - t);
        if (!l.warm) { await l.search.search(project, 'warm up', LIMIT, [], {}); l.warm = true; }
      }
      const indexed = new Set(IndexStore.ifExists(live[0].dataDir, project.id, (s) => s.files().filter((f) => f.skip === null).map((f) => f.path)) ?? []);
      const relevant = c.changed.filter((x) => x.status !== 'A' && indexed.has(x.path)).map((x) => x.path);
      if (!relevant.length) { skipped.noIndexedFile++; continue; }
      const query = stripNamedFiles(c.question, c.changed.map((x) => x.path));
      if (wordCount(query) < 3) { skipped.tooShortAfterStrip++; continue; }
      kept.push({ id: c.id, date: c.date, query, relevant });
      for (const l of live) {
        const r = await timed(l.search, project, query, {});
        l.run.set(c.id, { ...r, reading: charsToFirstRight(r.files, relevant, checkout.sizeOf) });
        if (!o.floor) continue;
        // The question of the commit half the list away: far in time, and the same pairing on every run.
        const other = candidates[(at + Math.floor(candidates.length / 2)) % candidates.length];
        l.floor.set(c.id, await timed(l.search, project, stripNamedFiles(other.question, other.changed.map((x) => x.path)), {}));
      }
    }
    const half = kept.slice(Math.floor(kept.length / 2));
    return {
      label: o.label, candidates: candidates.length, kept: kept.length, skipped,
      checkout: { moves: checkout.moves, totalMs: checkout.ms, p50Ms: quantile(moveMs, 0.5) },
      arms: Object.fromEntries(live.map((l) => [l.spec.name, { sync: { firstMs: l.syncMs[0] ?? 0, totalMs: l.syncMs.reduce((a, b) => a + b, 0), p50Ms: quantile(l.syncMs, 0.5), p95Ms: quantile(l.syncMs, 0.95) }, all: score(kept, l.run), newerHalf: score(half, l.run), ...(o.floor ? { floor: score(kept, l.floor) } : {}), ...(l !== live[0] ? { against: { arm: live[0].spec.name, ...pairedInterval(kept, live[0].run, l.run, (c, arm) => recallAt(c, arm, 3)) } } : {}) }])),
      cases: kept.map((c) => ({ id: c.id, query: c.query, relevant: c.relevant, arms: Object.fromEntries(live.map((l) => { const files = l.run.get(c.id)!.files; const i = files.findIndex((x) => c.relevant.includes(x)); return [l.spec.name, { rank: i === -1 ? null : i + 1, top: files.slice(0, CASE_TOP) }]; })) })),
    };
  } finally {
    checkout.dispose();
    for (const l of live) fs.rmSync(l.dataDir, { recursive: true, force: true });
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
