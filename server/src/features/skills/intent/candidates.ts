import type { SessionStage, SkillChoice, SkillSummary } from '../../../../../contracts/api.ts';
import { type CompanionCaps, withCompanions } from '../graph/expand.ts';
import type { SkillGraph } from '../graph/graph.ts';
import { recommendSkills, type RouterTuning } from '../router.ts';
import type { Fit } from '../stack.ts';
import type { Config } from '../../../shared/config.ts';

export interface PoolSizes { lexical: number; semantic: number; rewrite: number; limit: number }
export const poolSizes = (config: Config): PoolSizes => ({ lexical: config.skillIntentCandidates, semantic: config.skillIntentSemanticCandidates, rewrite: config.skillIntentRewriteCandidates, limit: config.skillIntentPoolLimit });
// semantic: fused into the words-only answer; meaning: cosine per skill used only as a candidate source, with no threshold.
export interface IntentPoolInput {
  prompt: string; stage: SessionStage | null; enabledIds: string[] | null; semantic: ReadonlyMap<string, number> | null;
  meaning: ReadonlyMap<string, number> | null; rewrite: string | null; tuning: RouterTuning; sizes: PoolSizes; graph: SkillGraph | null; caps: CompanionCaps; fit?: Fit | null;
}
export interface IntentPool { deterministic: SkillChoice[]; candidates: SkillChoice[]; worksWith: Map<string, string[]> }

// What the chat model may choose from: the words-only picks first, then the other sources taken in turn up to the limit.
export function intentPool(corpus: SkillSummary[], input: IntentPoolInput): IntentPool {
  const base = { stage: input.stage, enabledIds: input.enabledIds, semantic: input.semantic, fit: input.fit };
  const allowed = input.enabledIds ? new Set(input.enabledIds) : null;
  const open = (id: string) => !allowed || allowed.has(id);
  const expand = (chosen: SkillChoice[]) => (input.graph ? withCompanions(chosen, input.graph, open, input.caps) : chosen);
  const wide = (prompt: string, limit: number) => recommendSkills(corpus, { ...base, prompt, tuning: { ...input.tuning, limit, minScore: 0, relative: 0 } }).chosen;
  const deterministic = expand(recommendSkills(corpus, { ...base, prompt: input.prompt, tuning: input.tuning }).chosen);
  const byId = new Map(corpus.map((k) => [k.id, k]));
  const meaning = input.meaning
    ? [...input.meaning].filter(([id]) => open(id) && byId.has(id)).sort((a, b) => b[1] - a[1]).slice(0, input.sizes.semantic)
      .map(([id, cos]): SkillChoice => ({ id, name: byId.get(id)!.name, score: Math.round(cos * 100) / 100, reason: `close in meaning (${cos.toFixed(2)})` }))
    : [];
  const rewritten = input.rewrite ? wide(input.rewrite, input.sizes.rewrite).map((c) => ({ ...c, reason: `${c.reason} (restated in English)` })) : [];
  const sources = [wide(input.prompt, input.sizes.lexical), rewritten, meaning];
  const seen = new Set<string>();
  const candidates: SkillChoice[] = [];
  const take = (c: SkillChoice | undefined) => { if (c && candidates.length < input.sizes.limit && !seen.has(c.id)) { seen.add(c.id); candidates.push(c); } };
  deterministic.forEach(take);
  for (let i = 0; i < Math.max(0, ...sources.map((s) => s.length)); i++) for (const s of sources) take(s[i]);
  if (input.graph) withCompanions(candidates.slice(0, input.caps.seeds), input.graph, open, input.caps).forEach(take);
  const worksWith = new Map<string, string[]>();
  if (input.graph) for (const k of candidates) {
    const named = input.graph.links(k.id).filter((l) => (l.kind === 'references' || l.kind === 'declared') && seen.has(l.id)).map((l) => l.name);
    if (named.length) worksWith.set(k.id, named);
  }
  return { deterministic, candidates, worksWith };
}
