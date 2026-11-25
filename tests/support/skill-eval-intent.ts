import fs from 'node:fs';
import path from 'node:path';
import type { SkillChoice } from '../../contracts/api.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { routerTuning } from '../../server/src/features/skills/index.ts';
import { companionCaps } from '../../server/src/features/skills/graph/expand.ts';
import { type IntentPool, intentPool, poolSizes } from '../../server/src/features/skills/intent/candidates.ts';
import { IntentRefiner, keepWords } from '../../server/src/features/skills/intent/refiner.ts';
import { TaskRewriter } from '../../server/src/features/skills/intent/rewrite.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from './app.ts';
import { removeTree, tempDir } from './fixture.ts';
import { libraryGraph, loadCatalog, projectSubset, report, type Scenario, score, semanticScores, SUBSET_SIZE } from './skill-eval.ts';

const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]) : 0; };
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');

function candidateRecall(name: string, scenarios: Scenario[], pools: Map<string, IntentPool>, names: Map<string, string>): string {
  const t: Record<string, [number, number]> = { all: [0, 0], ar: [0, 0], en: [0, 0], mixed: [0, 0] };
  for (const s of scenarios) {
    const have = new Set(pools.get(s.id)!.candidates.map((c) => names.get(c.id)));
    for (const k of ['all', s.language]) { t[k][0] += s.skills.required.filter((r) => have.has(r)).length; t[k][1] += s.skills.required.length; }
  }
  const size = [...pools.values()].reduce((n, p) => n + p.candidates.length, 0) / Math.max(1, pools.size);
  return `${name.padEnd(24)} candidate recall ${Object.entries(t).map(([k, [a, b]]) => `${k}=${pct(a, b)}`).join(' ')} avgCandidates=${size.toFixed(1)}`;
}

// Candidate sources (words, words on an English restatement, meaning) and the chat rerank, with and without the words-only picks kept.
// Chat model from ACC_MODEL_CHAT_*, embeddings from ACC_MODEL_EMBEDDINGS_* (the meaning arms are skipped without them).
export async function evaluateIntent(catalogFile: string, scenariosFile: string, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const raw = JSON.parse(fs.readFileSync(scenariosFile, 'utf8')) as Scenario[] | { scenarios: Scenario[] };
  const scenarios = Array.isArray(raw) ? raw : raw.scenarios;
  const { skills, cleanup } = loadCatalog(catalogFile);
  const data = tempDir('eval-intent');
  try {
    const config = loadConfig({ ...env, ...isolatedEnv(data), ACC_SKILL_INTENT_KEEP_WORDS: '0' });
    const models = new ModelServices(config, new Store(config.dataDir), () => undefined);
    const chat = models.chat();
    if (!chat) throw new Error('set ACC_MODEL_CHAT_ADAPTER, _URL and _MODEL to a chat model');
    const meaning = models.embeddings() ? await semanticScores(skills, scenarios, env, data) : null;
    const graph = libraryGraph(skills, data);
    const tuning = routerTuning(config);
    const caps = companionCaps(config);
    const sizes = poolSizes(config);
    const describe = new Map(skills.map((k) => [k.id, k.description]));
    const names = new Map(skills.map((k) => [k.id, k.name]));
    const coldStart = performance.now();
    await chat.complete([{ role: 'user', content: 'Reply with the single word: ok' }], { maxTokens: 8 });
    const lines = [`model ${chat.id}; cold load ${Math.round(performance.now() - coldStart)} ms; embeddings ${meaning ? 'on' : 'off'}; pool ${JSON.stringify(sizes)}; graph ${JSON.stringify(caps)}`];
    const rewriter = new TaskRewriter(config);
    const rewrites = new Map<string, string | null>();
    const rewriteMs = new Map<string, number>();
    for (const s of scenarios) {
      const started = performance.now();
      rewrites.set(s.id, await rewriter.rewrite(s.task, chat));
      if (TaskRewriter.needed(s.task)) rewriteMs.set(s.id, performance.now() - started);
    }
    lines.push(`rewrite: ${rewriteMs.size} calls, ${[...rewrites.values()].filter(Boolean).length} used, warm p50=${quantile([...rewriteMs.values()], 0.5)} ms p95=${quantile([...rewriteMs.values()], 0.95)} ms`);
    const arms: [string, boolean, boolean][] = [['words', false, false], ['words+rewrite', false, true], ...(meaning ? [['words+meaning', true, false], ['words+meaning+rewrite', true, true]] as [string, boolean, boolean][] : [])];
    for (const narrowed of [true, false]) {
      lines.push(narrowed ? `-- project subset (${SUBSET_SIZE}+ skills) --` : `-- full catalog (${skills.length} skills) --`);
      const subsets = new Map(scenarios.map((s) => [s.id, narrowed ? projectSubset(s, skills) : skills]));
      const subsetOf = (s: Scenario) => subsets.get(s.id)!;
      const poolOf = (s: Scenario, withMeaning: boolean, withRewrite: boolean, linked: boolean) => intentPool(skills, {
        prompt: s.task, stage: s.stage, enabledIds: narrowed ? subsetOf(s).map((k) => k.id) : null, semantic: null,
        meaning: withMeaning ? meaning?.get(s.id) ?? null : null, rewrite: withRewrite ? rewrites.get(s.id) ?? null : null, tuning, sizes, graph: linked ? graph : null, caps,
      });
      lines.push(...report('routing', score(scenarios, subsetOf, (s) => poolOf(s, false, false, false).deterministic.map((c) => c.id))));
      lines.push(...report('graph', score(scenarios, subsetOf, (s) => poolOf(s, false, false, true).deterministic.map((c) => c.id))));
      for (const [name, withMeaning, withRewrite] of arms) {
        const pools = new Map(scenarios.map((s) => [s.id, poolOf(s, withMeaning, withRewrite, true)]));
        lines.push(candidateRecall(name, scenarios, pools, names));
        const refiner = new IntentRefiner(config);
        const rerank = new Map<string, SkillChoice[]>();
        const kept = new Map<string, SkillChoice[]>();
        const total: number[] = [];
        let fallbacks = 0;
        for (const s of scenarios) {
          const pool = pools.get(s.id)!;
          const started = performance.now();
          const r = await refiner.refine({ task: s.task, stage: s.stage, candidates: pool.candidates, deterministic: pool.deterministic, worksWith: pool.worksWith, describe: (id) => describe.get(id) ?? '', chat });
          if (pool.candidates.length) total.push(performance.now() - started + (withRewrite ? rewriteMs.get(s.id) ?? 0 : 0));
          if (r.fallback) fallbacks++;
          rerank.set(s.id, r.chosen);
          kept.set(s.id, r.fallback || r.noneNeeded ? r.chosen : keepWords(r.chosen, pool.deterministic));
        }
        lines.push(...report(`intent ${name}`, score(scenarios, subsetOf, (s) => rerank.get(s.id)!.map((c) => c.id))));
        lines.push(...report(`intent ${name} keep`, score(scenarios, subsetOf, (s) => kept.get(s.id)!.map((c) => c.id))));
        lines.push(`intent ${name} warm latency (rewrite + rerank) p50=${quantile(total, 0.5)} ms p95=${quantile(total, 0.95)} ms over ${total.length}; fallbacks=${fallbacks}`);
      }
    }
    return lines;
  } finally { cleanup(); removeTree(data); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const [catalog, scenarios] = process.argv.slice(2);
  if (!catalog || !scenarios) throw new Error('usage: node tests/support/skill-eval-intent.ts <catalog.json> <scenarios.json>  (chat model from ACC_MODEL_CHAT_*, optional embeddings from ACC_MODEL_EMBEDDINGS_*)');
  console.log((await evaluateIntent(catalog, scenarios)).join('\n'));
}
