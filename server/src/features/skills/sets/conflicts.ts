import type { SkillSetConflict } from '../../../../../contracts/api.ts';
import { foldedTerms } from '../../../shared/text.ts';
import { STOPWORDS } from '../glossary.ts';
import { stem } from '../router.ts';
import { stageOf, type SetSkill } from './order.ts';

export interface ConflictTuning { overlap: number; ruleShared: number; quoteChars: number; maxReported: number }

const NEGATIVE = /\b(never|do not|don't|dont|avoid|must not|mustn't|no more than|forbidden|instead of)\b/i;
const POSITIVE = /\b(always|must|prefer|use|should)\b/i;
const POLARITY_WORDS = new Set(['never', 'not', 'don', 'dont', 'avoid', 'must', 'mustn', 'forbidden', 'instead', 'always', 'prefer', 'use', 'should', 'more', 'than'].map(stem));

const content = (text: string) => new Set(foldedTerms(text).filter((t) => t.length > 2 && !STOPWORDS.has(t)).map(stem).filter((t) => !POLARITY_WORDS.has(t)));
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const firstSentence = (s: string) => s.split(/\.(?:\s|$)/)[0].trim();

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

interface Rule { text: string; negative: boolean; terms: Set<string> }

// Short imperative lines only: a rule is one line that says always or never about something.
function rulesOf(body: string): Rule[] {
  const out: Rule[] = [];
  for (const raw of body.split(/\n+/)) {
    // Tables, checklists and link lines describe or point; they are not rules.
    if (/^\s*\||^\s*[-*+]?\s*\[[ xX]\]|\]\(/.test(raw)) continue;
    const text = raw.replace(/^[\s>*\-+\d.)#]+/, '').replace(/[*_`]/g, '').trim();
    if (text.length < 12 || text.length > 240) continue;
    const negative = NEGATIVE.test(text);
    if (!negative && !POSITIVE.test(text)) continue;
    out.push({ text, negative, terms: content(text) });
  }
  return out;
}

// Flagged for the person to judge before sending; nothing here drops or changes a skill.
export function findConflicts(skills: SetSkill[], tuning: ConflictTuning): SkillSetConflict[] {
  const found: SkillSetConflict[] = [];
  const stages = skills.map(stageOf);
  const words = skills.map((s) => content(`${s.name.replace(/[-:_]/g, ' ')} ${firstSentence(s.description)}`));
  const rules = skills.map((s) => rulesOf(s.body));
  for (let i = 0; i < skills.length; i++) for (let j = i + 1; j < skills.length; j++) {
    const [a, b] = [skills[i], skills[j]];
    const same = a.name.toLowerCase() === b.name.toLowerCase();
    if (same || ((!stages[i] || !stages[j] || stages[i] === stages[j]) && jaccard(words[i], words[j]) >= tuning.overlap)) {
      found.push({ kind: 'same-step', skills: [a.id, b.id], note: same ? `Both are named ${a.name}.` : 'Both describe the same work; the agent may follow either, or both at once.', lines: [{ skillId: a.id, text: clip(firstSentence(a.description), tuning.quoteChars) }, { skillId: b.id, text: clip(firstSentence(b.description), tuning.quoteChars) }] });
    }
    let best: { x: Rule; y: Rule; shared: string[] } | null = null;
    for (const x of rules[i]) for (const y of rules[j]) {
      if (x.negative === y.negative) continue;
      const shared = [...x.terms].filter((t) => y.terms.has(t));
      if (shared.length >= tuning.ruleShared && (!best || shared.length > best.shared.length)) best = { x, y, shared };
    }
    // Measured: most such pairs agree in other words, and local models could not tell them apart, so this asks, not asserts.
    if (best) found.push({ kind: 'rules', skills: [a.id, b.id], note: `One says never and the other says do, both about ${best.shared.slice(0, 4).join(', ')}. ERZA cannot tell whether they clash; read both.`, lines: [{ skillId: a.id, text: clip(best.x.text, tuning.quoteChars) }, { skillId: b.id, text: clip(best.y.text, tuning.quoteChars) }] });
  }
  return found.slice(0, tuning.maxReported);
}
