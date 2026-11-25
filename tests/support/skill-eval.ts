import fs from 'node:fs';
import path from 'node:path';
import type { SkillSummary } from '../../contracts/api.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { recommendSkills, routerTuning, SkillLibrary, type RouterTuning } from '../../server/src/features/skills/index.ts';
import { companionCaps, type CompanionCaps, withCompanions } from '../../server/src/features/skills/graph/expand.ts';
import { SkillGraph } from '../../server/src/features/skills/graph/graph.ts';
import { graphEntry } from '../../server/src/features/skills/graph/links.ts';
import { SkillVectors } from '../../server/src/features/skills/semantic.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv, waitFor } from './app.ts';
import { removeTree, tempDir } from './fixture.ts';
import { writeSkill } from './library.ts';

interface CatalogEntry { name: string; description: string; scope: string; collection: string }
export interface Scenario { id: string; language: 'ar' | 'en' | 'mixed'; task: string; stage: 'explore' | 'plan' | 'build' | 'review' | 'write' | null; skills: { required: string[]; acceptable: string[]; none: boolean; distractors: string[] } }
type Chooser = (s: Scenario, subset: SkillSummary[]) => string[];
type Semantic = Map<string, ReadonlyMap<string, number>>;

export const SUBSET_SIZE = 15;

function seeded(seed: string): () => number {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return ((h >>> 0) % 100000) / 100000; };
}

export function loadCatalog(file: string): { skills: SkillSummary[]; library: SkillLibrary; cleanup: () => void } {
  const entries = JSON.parse(fs.readFileSync(file, 'utf8')) as CatalogEntry[] | { skills: CatalogEntry[] };
  const list = Array.isArray(entries) ? entries : entries.skills;
  const data = tempDir('eval');
  const root = path.join(data, 'skills');
  list.forEach((e, i) => writeSkill(root, `s${i}`, { name: e.name, description: `"${e.description.replace(/\s+/g, ' ')}"`, metadata: `\n  category: ${e.collection.replace(/[:\n]/g, ' ')}` }));
  const library = new SkillLibrary(loadConfig({ ...isolatedEnv(data), ACC_SKILL_ROOTS: root, ACC_SKILL_CACHE_MS: '600000' }), () => []);
  return { skills: library.all(), library, cleanup: () => removeTree(data) };
}

// The project is the skills the scenario needs plus its distractors, filled to a realistic size with other skills.
export function projectSubset(s: Scenario, all: SkillSummary[]): SkillSummary[] {
  const wanted = new Set([...s.skills.required, ...s.skills.acceptable, ...s.skills.distractors]);
  const keep = all.filter((k) => wanted.has(k.name));
  const rand = seeded(s.id);
  const rest = all.filter((k) => !wanted.has(k.name)).map((k) => ({ k, r: rand() })).sort((a, b) => a.r - b.r).map((x) => x.k);
  return [...keep, ...rest].slice(0, Math.max(SUBSET_SIZE, keep.length));
}

export interface Tally { n: number; reqTotal: number; reqHit: number; covered: number; withReq: number; chosen: number; unnecessary: number; distractor: number; noneCases: number; noneTrue: number; noneFalsePositive: number; passed: number }
const blank = (): Tally => ({ n: 0, reqTotal: 0, reqHit: 0, covered: 0, withReq: 0, chosen: 0, unnecessary: 0, distractor: 0, noneCases: 0, noneTrue: 0, noneFalsePositive: 0, passed: 0 });

export function score(scenarios: Scenario[], subsetOf: (s: Scenario) => SkillSummary[], choose: Chooser): Record<string, Tally> {
  const out: Record<string, Tally> = { all: blank(), ar: blank(), en: blank(), mixed: blank() };
  for (const s of scenarios) {
    const subset = subsetOf(s);
    const byId = new Map(subset.map((k) => [k.id, k.name]));
    const names = new Set(choose(s, subset).map((id) => byId.get(id)!));
    const { required, acceptable, distractors, none } = s.skills;
    const ok = new Set([...required, ...acceptable]);
    const unnecessary = [...names].filter((n) => !ok.has(n)).length;
    const hit = required.filter((r) => names.has(r)).length;
    const pass = none ? names.size === 0 : required.length ? hit === required.length && unnecessary === 0 : unnecessary === 0;
    for (const t of [out.all, out[s.language]]) {
      t.n++; t.chosen += names.size; t.unnecessary += unnecessary; t.distractor += distractors.filter((d) => names.has(d)).length;
      if (required.length) { t.withReq++; t.reqTotal += required.length; t.reqHit += hit; if (hit === required.length) t.covered++; }
      if (none) { t.noneCases++; if (names.size === 0) t.noneTrue++; else t.noneFalsePositive++; }
      if (pass) t.passed++;
    }
  }
  return out;
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');

export function report(name: string, t: Record<string, Tally>): string[] {
  return Object.entries(t).map(([lang, x]) => `${name.padEnd(24)} ${lang.padEnd(6)} n=${String(x.n).padStart(2)} recall=${pct(x.reqHit, x.reqTotal).padStart(4)} fullyCovered=${pct(x.covered, x.withReq).padStart(4)} avgChosen=${(x.chosen / Math.max(1, x.n)).toFixed(1).padStart(5)} unnecessary=${(x.unnecessary / Math.max(1, x.n)).toFixed(2)} distractorHits=${x.distractor} noneAcc=${pct(x.noneTrue, x.noneCases).padStart(4)} noneFalsePos=${x.noneFalsePositive} pass=${pct(x.passed, x.n)}`);
}

function loadScenarios(file: string): Scenario[] {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Scenario[] | { scenarios: Scenario[] };
  return Array.isArray(raw) ? raw : raw.scenarios;
}

export function evaluate(catalogFile: string, scenariosFile: string, overrides: Partial<RouterTuning> = {}): string[] {
  const tuning: RouterTuning = { ...routerTuning(loadConfig({})), ...overrides };
  const scenarios = loadScenarios(scenariosFile);
  const { skills, library, cleanup } = loadCatalog(catalogFile);
  try {
    const subsets = new Map(scenarios.map((s) => [s.id, projectSubset(s, skills)]));
    const subsetOf = (s: Scenario) => subsets.get(s.id)!;
    const ids = (subset: SkillSummary[]) => subset.map((k) => k.id);
    const router: Chooser = (s, subset) => recommendSkills(skills, { prompt: s.task, stage: s.stage, enabledIds: ids(subset), tuning }).chosen.map((c) => c.id);
    const routerFull: Chooser = (s) => recommendSkills(skills, { prompt: s.task, stage: s.stage, tuning }).chosen.map((c) => c.id);
    const topK: Chooser = (s, subset) => recommendSkills(skills, { prompt: s.task, stage: s.stage, enabledIds: ids(subset), tuning: { ...tuning, minScore: 0, relative: 0 } }).chosen.map((c) => c.id);
    const everything: Chooser = (_s, subset) => ids(subset);
    const substring: Chooser = (s, subset) => library.search({ q: s.task, ids: ids(subset), limit: 1000 }).skills.map((k) => k.id);
    const lines: string[] = [`-- project subset (${SUBSET_SIZE}+ skills) --`];
    const subsetRuns: [string, Chooser][] = [['router (narrowed)', router], ['router top-5 no cutoff', topK], ['all project skills', everything], ['substring search', substring]];
    for (const [name, choose] of subsetRuns) lines.push(...report(name, score(scenarios, subsetOf, choose)));
    lines.push(`-- full catalog (${skills.length} skills) --`);
    const full: [string, Chooser][] = [['router (narrowed)', routerFull], ['all skills', everything], ['substring search', substring]];
    for (const [name, choose] of full) lines.push(...report(name, score(scenarios, () => skills, choose)));
    return lines;
  } finally { cleanup(); }
}

// The route's own path: the catalog embedded once through SkillVectors, then one query embedding per task.
export async function semanticScores(skills: SkillSummary[], scenarios: Scenario[], env: NodeJS.ProcessEnv, dataDir: string): Promise<Semantic> {
  const config = loadConfig({ ...env, ...isolatedEnv(dataDir) });
  const models = new ModelServices(config, new Store(config.dataDir), () => undefined);
  if (!models.embeddings()) throw new Error(`embeddings: ${models.status('embeddings').problem}`);
  const vectors = new SkillVectors(config, () => models.embeddings());
  vectors.ensure(skills);
  await waitFor(async () => {
    const state = vectors.status(skills).state;
    if (state === 'failed') throw new Error('embedding the skill catalog failed');
    return state === 'ready';
  }, config.modelTimeoutMs);
  const out: Semantic = new Map();
  for (const s of scenarios) {
    const scores = await vectors.scores(skills, s.task);
    if (!scores) throw new Error(`embedding the task of ${s.id} failed`);
    out.set(s.id, scores);
  }
  return out;
}

export interface HybridEval { lines: string[]; lexical: Record<string, Tally>; hybrid: Record<string, Tally>[] }

// Lexical against hybrid on the project subset and the full catalog; each grid entry overrides the env's tuning.
export async function evaluateHybrid(catalogFile: string, scenariosFile: string, env: NodeJS.ProcessEnv = process.env, grid: Partial<RouterTuning>[] = [{}]): Promise<HybridEval> {
  const base = routerTuning(loadConfig(env));
  const scenarios = loadScenarios(scenariosFile);
  const { skills, cleanup } = loadCatalog(catalogFile);
  const data = tempDir('eval-sem');
  try {
    const semantic = await semanticScores(skills, scenarios, env, data);
    const subsets = new Map(scenarios.map((s) => [s.id, projectSubset(s, skills)]));
    const subsetOf = (s: Scenario) => subsets.get(s.id)!;
    const router = (tuning: RouterTuning, sem: Semantic | null, narrowed: boolean): Chooser => (s, subset) =>
      recommendSkills(skills, { prompt: s.task, stage: s.stage, enabledIds: narrowed ? subset.map((k) => k.id) : null, semantic: sem?.get(s.id) ?? null, tuning }).chosen.map((c) => c.id);
    const label = (t: RouterTuning) => `hybrid w=${t.semanticWeight} min=${t.semanticMin}`;
    const lexical = score(scenarios, subsetOf, router(base, null, true));
    const lines = [`-- project subset (${SUBSET_SIZE}+ skills) --`, ...report('lexical', lexical)];
    const hybrid = grid.map((g) => {
      const t = score(scenarios, subsetOf, router({ ...base, ...g }, semantic, true));
      lines.push(...report(label({ ...base, ...g }), t));
      return t;
    });
    lines.push(`-- full catalog (${skills.length} skills) --`, ...report('lexical', score(scenarios, () => skills, router(base, null, false))));
    for (const g of grid) lines.push(...report(label({ ...base, ...g }), score(scenarios, () => skills, router({ ...base, ...g }, semantic, false))));
    return { lines, lexical, hybrid };
  } finally { cleanup(); removeTree(data); }
}

// The catalog file holds no SKILL.md bodies, so links come from the real library on disk (read only), matched by name.
export function libraryGraph(skills: SkillSummary[], dataDir: string): SkillGraph {
  const config = loadConfig({ ACC_DATA_DIR: dataDir });
  const bodies = new Map<string, ReturnType<typeof graphEntry>[]>();
  for (const real of new SkillLibrary(config, () => []).all()) bodies.set(real.name, [...(bodies.get(real.name) ?? []), graphEntry(real, config.skillGraphBodyChars)]);
  return new SkillGraph(skills.map((s) => {
    const found = bodies.get(s.name) ?? [];
    return { id: s.id, name: s.name, collection: s.collection, body: found.map((f) => f.body).join('\n'), metadata: Object.assign({}, ...found.map((f) => f.metadata)) };
  }));
}

export const GRAPH_GRID: [string, Partial<CompanionCaps>][] = [
  ['graph refs 1x1 any hub', { minWeight: 1, seeds: 1, companions: 1, hubLimit: 1000 }],
  ['graph refs 1x1 hub<=4', { minWeight: 1, seeds: 1, companions: 1, hubLimit: 4 }],
  ['graph refs 1x1 hub<=10', { minWeight: 1, seeds: 1, companions: 1, hubLimit: 10 }],
  ['graph refs 2x2 hub<=6', { minWeight: 1, seeds: 2, companions: 2, hubLimit: 6 }],
  ['graph refs+back 2x2 hub<=6', { minWeight: 0.6, seeds: 2, companions: 2, hubLimit: 6 }],
  ['graph +family 2x2 hub<=6', { minWeight: 0.4, seeds: 2, companions: 2, hubLimit: 6 }],
];

// Routing against routing plus linked skills, words only and (with semantic) words and meaning.
export async function evaluateGraph(catalogFile: string, scenariosFile: string, env: NodeJS.ProcessEnv = process.env, semantic = false): Promise<string[]> {
  const base = routerTuning(loadConfig(env));
  const defaults = companionCaps(loadConfig(env));
  const scenarios = loadScenarios(scenariosFile);
  const { skills, cleanup } = loadCatalog(catalogFile);
  const data = tempDir('eval-graph');
  try {
    const graph = libraryGraph(skills, data);
    const vectors = semantic ? await semanticScores(skills, scenarios, env, data) : null;
    const subsets = new Map(scenarios.map((s) => [s.id, projectSubset(s, skills)]));
    const route = (s: Scenario, only: SkillSummary[] | null, sem: boolean) =>
      recommendSkills(skills, { prompt: s.task, stage: s.stage, enabledIds: only ? only.map((k) => k.id) : null, semantic: sem ? vectors?.get(s.id) ?? null : null, tuning: base }).chosen;
    const arm = (caps: CompanionCaps | null, sem: boolean, narrowed: boolean): Chooser => (s, subset) => {
      const chosen = route(s, narrowed ? subset : null, sem);
      const allowed = new Set(subset.map((k) => k.id));
      return (caps ? withCompanions(chosen, graph, (id) => allowed.has(id), caps) : chosen).map((c) => c.id);
    };
    const lines = [`graph: ${skills.length} skills, ${graph.edges} links; default caps ${JSON.stringify(defaults)}`];
    for (const narrowed of [true, false]) {
      lines.push(narrowed ? `-- project subset (${SUBSET_SIZE}+ skills) --` : `-- full catalog (${skills.length} skills) --`);
      const subsetOf = narrowed ? (s: Scenario) => subsets.get(s.id)! : () => skills;
      for (const sem of semantic ? [false, true] : [false]) {
        const tag = sem ? ' +meaning' : '';
        lines.push(...report(`routing${tag}`, score(scenarios, subsetOf, arm(null, sem, narrowed))));
        for (const [name, caps] of [['graph (config)', {}] as [string, Partial<CompanionCaps>], ...GRAPH_GRID]) lines.push(...report(`${name}${tag}`, score(scenarios, subsetOf, arm({ ...defaults, ...caps }, sem, narrowed))));
      }
    }
    return lines;
  } finally { cleanup(); removeTree(data); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const [catalog, scenarios, mode] = process.argv.slice(2);
  if (!catalog || !scenarios) throw new Error('usage: node tests/support/skill-eval.ts <catalog.json> <scenarios.json> [--semantic | --graph | --graph-semantic]');
  const lines = mode === '--semantic' ? (await evaluateHybrid(catalog, scenarios)).lines
    : mode?.startsWith('--graph') ? await evaluateGraph(catalog, scenarios, process.env, mode === '--graph-semantic')
    : evaluate(catalog, scenarios);
  console.log(lines.join('\n'));
}
