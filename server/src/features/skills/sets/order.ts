import type { SessionStage, SkillSetStep } from '../../../../../contracts/api.ts';
import { foldedTerms } from '../../../shared/text.ts';
import { STAGE_WORDS } from '../glossary.ts';
import { mentionedNames } from '../graph/graph.ts';
import { stem } from '../router.ts';

export interface SetSkill { id: string; name: string; description: string; body: string }
export interface OrderTuning { stageOrder: readonly SessionStage[]; quoteChars: number }

// Why a kind of work sits where it does; true whatever order the stages are configured in.
const STAGE_WHY: Record<SessionStage, string> = {
  explore: 'it finds what the later steps need',
  plan: 'it decides what gets built',
  build: 'it makes the change',
  write: 'it writes the work up',
  review: 'it checks the work done before it',
};

const STAGE_TERMS = Object.entries(STAGE_WORDS).map(([s, words]) => [s as SessionStage, new Set(words.map(stem))] as const);
const stagesIn = (text: string): SessionStage[] => {
  const terms = new Set(foldedTerms(text).map(stem));
  return STAGE_TERMS.filter(([, words]) => [...words].some((w) => terms.has(w))).map(([s]) => s);
};

// The name decides when it names one kind of work; the description's first sentence settles a tie or a silent name.
export function stageOf(skill: Pick<SetSkill, 'name' | 'description'>): SessionStage | null {
  const byName = stagesIn(skill.name.replace(/[-:_]/g, ' '));
  if (byName.length === 1) return byName[0];
  const byLine = stagesIn(skill.description.split(/\.(?:\s|$)/)[0]);
  const pool = byName.length ? byLine.filter((s) => byName.includes(s)) : byLine;
  return pool.length === 1 ? pool[0] : null;
}

const FIRST = /\b(first|beforehand|prerequisite|should exist|must (?:also )?load|before (?:any|using|running|you|this|starting|the first))\b/i;
const AFTER = /\b(next stage|next step|then offer|feeds? into|hands? (?:it )?off to|afterwards|follow(?:ed)? (?:up )?(?:by|with))\b/i;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function mentions(sentence: string, name: string): number {
  const lower = name.toLowerCase();
  if (mentionedNames(sentence).has(lower) || /[-:]/.test(lower)) {
    const at = new RegExp(`(?<![\\w-])${escape(lower)}(?![\\w-])`, 'i').exec(sentence);
    if (at) return at.index;
  }
  return -1;
}

interface Edge { from: number; to: number; source: number; quote: string }

// What a skill's own text says about the order of other skills in this set, read sentence by sentence.
export function textEdges(skills: SetSkill[], quoteChars: number): Edge[] {
  const edges: Edge[] = [];
  skills.forEach((a, ai) => {
    for (const raw of a.body.split(/(?<=[.!?])\s+|\n+/)) {
      const sentence = raw.replace(/[*_]/g, '').trim();
      if (!FIRST.test(sentence) && !AFTER.test(sentence)) continue;
      const named = skills.map((b, bi) => ({ bi, at: mentions(sentence, b.name) })).filter((m) => m.at >= 0).sort((x, y) => x.at - y.at);
      const others = named.filter((m) => m.bi !== ai);
      if (others.length === 0) continue;
      const quote = sentence.length > quoteChars ? `${sentence.slice(0, quoteChars - 1).trimEnd()}…` : sentence;
      // "X first, then Y" and "X feeds into Y" put the named skills in the order they are written.
      if ((others.length >= 2 && /\bfirst\b/i.test(sentence) && /\bthen\b/i.test(sentence)) || (named.length > others.length && AFTER.test(sentence))) {
        for (let i = 1; i < named.length; i++) edges.push({ from: named[i - 1].bi, to: named[i].bi, source: ai, quote });
      } else if (FIRST.test(sentence)) for (const m of others) edges.push({ from: m.bi, to: ai, source: ai, quote });
      else for (const m of others) edges.push({ from: ai, to: m.bi, source: ai, quote });
    }
  });
  return edges;
}

// Stable: with no signal a skill keeps its place. A signal that would contradict a stronger one is left out.
export function orderSet(skills: SetSkill[], tuning: OrderTuning): SkillSetStep[] {
  const n = skills.length;
  const after = skills.map(() => new Set<number>());
  const reaches = (from: number, to: number): boolean => {
    const seen = new Set<number>();
    const walk = (i: number): boolean => i === to || (!seen.has(i) && (seen.add(i), [...after[i]].some(walk)));
    return walk(from);
  };
  const kept: Edge[] = [];
  for (const e of textEdges(skills, tuning.quoteChars)) {
    if (e.from === e.to || after[e.from].has(e.to) || reaches(e.to, e.from)) continue;
    after[e.from].add(e.to);
    kept.push(e);
  }
  const stages = skills.map(stageOf);
  const rank = (s: SessionStage | null) => (s ? tuning.stageOrder.indexOf(s) : -1);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const ri = rank(stages[i]);
    const rj = rank(stages[j]);
    if (ri >= 0 && rj >= 0 && ri < rj && !reaches(j, i)) after[i].add(j);
  }
  const before = skills.map((_, i) => [...Array(n).keys()].filter((p) => after[p].has(i)).length);
  const order: number[] = [];
  const placed = new Set<number>();
  while (order.length < n) {
    const next = [...Array(n).keys()].find((i) => !placed.has(i) && before[i] === 0) ?? [...Array(n).keys()].find((i) => !placed.has(i))!;
    placed.add(next);
    order.push(next);
    for (const j of after[next]) before[j]--;
  }
  const staged = stages.filter((s) => s !== null);
  return order.map((i, at) => {
    const s = skills[i];
    const into = kept.find((e) => e.to === i);
    const out = kept.find((e) => e.from === i);
    const stage = stages[i];
    let reason: string;
    let basis: SkillSetStep['basis'];
    if (into || out) {
      const e = (into ?? out)!;
      const other = skills[into ? e.from : e.to].name;
      reason = `${into ? 'after' : 'before'} ${other}: ${skills[e.source].name} says "${e.quote}"`;
      basis = 'skill-text';
    } else if (stage && new Set(staged).size > 1) {
      const earlier = order.slice(0, at).map((k) => stages[k]).filter((x): x is SessionStage => x !== null && x !== stage);
      const later = order.slice(at + 1).map((k) => stages[k]).filter((x): x is SessionStage => x !== null && x !== stage);
      reason = earlier.length ? `${stage} comes after ${earlier[earlier.length - 1]}: ${STAGE_WHY[stage]}` : `${stage} comes before ${later[0]}: ${STAGE_WHY[stage]}`;
      basis = 'stage';
    } else {
      reason = stage ? `the same kind of work (${stage}) as the others and nothing in the files orders them, so it keeps its place` : 'nothing in its files or its kind of work places it, so it keeps its place';
      basis = 'kept';
    }
    return { id: s.id, name: s.name, stage, reason, basis };
  });
}
