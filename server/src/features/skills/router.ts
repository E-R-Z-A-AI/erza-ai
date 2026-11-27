import type { SessionStage, SkillChoice, SkillRecommendation, SkillSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { foldText, foldedTerms } from '../../shared/text.ts';
import { GLOSSARY, STAGE_WORDS, STOPWORDS } from './glossary.ts';
import type { Fit } from './stack.ts';

export interface RouterTuning {
  limit: number;
  minScore: number;
  relative: number;
  stageBoost: number;
  similar: number;
  glossaryWeight: number;
  bm25B: number;
  semanticWeight: number;
  semanticMin: number;
}

export function routerTuning(config: Config): RouterTuning {
  return { limit: config.skillRecommendLimit, minScore: config.skillRecommendMinScore, relative: config.skillRecommendRelative, stageBoost: config.skillStageBoost, similar: config.skillSimilarity, glossaryWeight: config.skillGlossaryWeight, bm25B: config.skillRouterB, semanticWeight: config.skillSemanticWeight, semanticMin: config.skillSemanticMin };
}

const K1 = 1.2;
const FIELD_WEIGHT = { name: 3, collection: 0.5, description: 1 };

const GLOSSARY_KEYS = Object.entries(GLOSSARY).map(([k, v]) => [foldText(k), v] as const).sort((a, b) => b[0].length - a[0].length);

export function stem(term: string): string {
  if (term.length > 5 && term.endsWith('ing')) return term.slice(0, -3);
  if (term.length > 4 && term.endsWith('ies')) return `${term.slice(0, -3)}y`;
  if (term.length > 4 && /(?:s|x|z|ch|sh)es$/.test(term)) return term.slice(0, -2);
  if (term.length > 4 && term.endsWith('ed')) return term.slice(0, -2);
  if (term.length > 3 && term.endsWith('s') && !term.endsWith('ss')) return term.slice(0, -1);
  if (term.startsWith('ال') && term.length > 4) return term.slice(2);
  return term;
}

export const terms = (text: string) => foldedTerms(text).filter((t) => !STOPWORDS.has(t) && t.length > 1).map(stem);

interface Doc { skill: SkillSummary; tf: Map<string, number>; length: number; signature: Set<string>; name: Set<string> }

interface QueryTerm { w: number; shown: string; from?: string }

function expand(prompt: string, weight: number): Map<string, QueryTerm> {
  const folded = foldText(prompt);
  const out = new Map<string, QueryTerm>();
  for (const raw of foldedTerms(prompt)) if (!STOPWORDS.has(raw) && raw.length > 1) out.set(stem(raw), { w: 1, shown: raw });
  for (const [key, english] of GLOSSARY_KEYS) {
    if (!folded.includes(key)) continue;
    for (const e of english) if (!out.has(stem(e))) out.set(stem(e), { w: weight, shown: e, from: key });
  }
  return out;
}

export class SkillIndex {
  private readonly docs: Doc[];
  private readonly df = new Map<string, number>();
  private readonly byId = new Map<string, Doc>();
  private readonly average: number;

  constructor(skills: SkillSummary[]) {
    this.docs = skills.map((skill) => {
      const tf = new Map<string, number>();
      const add = (text: string, weight: number) => { for (const t of terms(text)) tf.set(t, (tf.get(t) ?? 0) + weight); };
      add(skill.name, FIELD_WEIGHT.name);
      add(skill.description, FIELD_WEIGHT.description);
      add(skill.collection, FIELD_WEIGHT.collection);
      let length = 0;
      for (const [t, n] of tf) { length += n; this.df.set(t, (this.df.get(t) ?? 0) + 1); }
      const doc = { skill, tf, length, signature: new Set(terms(`${skill.name} ${skill.description}`)), name: new Set(terms(skill.name)) };
      this.byId.set(skill.id, doc);
      return doc;
    });
    this.average = this.docs.reduce((n, d) => n + d.length, 0) / Math.max(1, this.docs.length);
  }

  get size(): number { return this.docs.length; }

  recommend(prompt: string, options: { stage?: SessionStage | null; only?: ReadonlySet<string> | null; semantic?: ReadonlyMap<string, number> | null; fit?: Fit | null; tuning: RouterTuning }): Omit<SkillRecommendation, 'durationMs'> {
    const tune = options.tuning;
    const query = expand(prompt, tune.glossaryWeight);
    const stageWords = new Set((options.stage ? STAGE_WORDS[options.stage] ?? [] : []).map(stem));
    const candidates = options.only ? this.docs.filter((d) => options.only!.has(d.skill.id)) : this.docs;
    const n = this.docs.length;
    const floor = Math.log(1 + n);
    const sem = options.semantic ?? null;
    const scored: { doc: Doc; score: number; matched: string[]; cos: number }[] = [];
    for (const doc of candidates) {
      let score = 0;
      const matched: string[] = [];
      for (const [term, { w, from, shown }] of query) {
        const tf = doc.tf.get(term);
        if (!tf) continue;
        const df = this.df.get(term) ?? 1;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += w * idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - tune.bm25B + (tune.bm25B * doc.length) / this.average)));
        matched.push(from ? `${shown} (${from})` : shown);
      }
      if (score > 0 && [...stageWords].some((t) => doc.tf.has(t))) score *= 1 + tune.stageBoost;
      const grounded = matched.length >= 2 || [...query.keys()].some((t) => doc.name.has(t));
      const words = grounded && score >= tune.minScore * floor;
      const cos = sem?.get(doc.skill.id) ?? 0;
      if (words || (sem && cos >= tune.semanticMin)) scored.push({ doc, score: words ? score : 0, matched: words ? matched : [], cos });
    }
    if (sem) {
      const topWords = Math.max(0, ...scored.map((s) => s.score));
      for (const s of scored) {
        const lexical = topWords ? s.score / topWords : 0;
        const meaning = Math.min(1, Math.max(0, (s.cos - tune.semanticMin) / (1 - tune.semanticMin)));
        const staged = s.score === 0 && [...stageWords].some((t) => s.doc.tf.has(t));
        s.score = ((1 - tune.semanticWeight) * lexical + tune.semanticWeight * meaning) * (staged ? 1 + tune.stageBoost : 1);
      }
    }
    const top = Math.max(0, ...scored.map((s) => s.score));
    // The cutoff is taken before the project's stack, so the stack only reorders: a demoted skill moves down, not out.
    const ranked = scored.map((s) => { const fit = options.fit?.(s.doc.skill.id); return { ...s, raw: s.score, score: s.score * (fit?.factor ?? 1), note: fit?.note ?? null }; })
      .filter((s) => Math.max(s.raw, s.score) >= top * tune.relative)
      .sort((a, b) => b.score - a.score || a.doc.skill.name.localeCompare(b.doc.skill.name));
    const chosen: SkillChoice[] = [];
    const twins = new Map<string, string[]>();
    for (const s of ranked) {
      if (chosen.length >= tune.limit) break;
      const kept = chosen.find((c) => jaccard(this.byId.get(c.id)!.signature, s.doc.signature) >= tune.similar);
      if (kept) { twins.set(kept.id, [...(twins.get(kept.id) ?? []), s.doc.skill.name]); continue; }
      const reason = reasonOf(s, sem !== null, tune.semanticMin);
      chosen.push({ id: s.doc.skill.id, name: s.doc.skill.name, score: Math.round(s.score * 100) / 100, reason: s.note ? `${reason}; ${s.note}` : reason });
    }
    for (const c of chosen) { const t = twins.get(c.id); if (t) c.reason += `; near-identical: ${t.join(', ')}`; }
    return { chosen, noneNeeded: chosen.length === 0, considered: candidates.length, stage: options.stage ?? null };
  }
}

function reasonOf(s: { matched: string[]; cos: number }, hybrid: boolean, min: number): string {
  const words = s.matched.slice(0, 6).join(', ');
  if (!hybrid) return `matched ${words}`;
  if (words && s.cos >= min) return `matched by words and meaning (${s.cos.toFixed(2)}): ${words}`;
  return words ? `matched by words: ${words}` : `matched by meaning (${s.cos.toFixed(2)})`;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

const indexes = new WeakMap<SkillSummary[], SkillIndex>();

export function recommendSkills(corpus: SkillSummary[], input: { prompt: string; stage?: SessionStage | null; enabledIds?: string[] | null; semantic?: ReadonlyMap<string, number> | null; fit?: Fit | null; tuning: RouterTuning }): SkillRecommendation {
  const started = performance.now();
  let index = indexes.get(corpus);
  if (!index) { index = new SkillIndex(corpus); indexes.set(corpus, index); }
  const result = index.recommend(input.prompt, { stage: input.stage, only: input.enabledIds ? new Set(input.enabledIds) : null, semantic: input.semantic, fit: input.fit, tuning: input.tuning });
  return { ...result, durationMs: Math.round((performance.now() - started) * 100) / 100 };
}
