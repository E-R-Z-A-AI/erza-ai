import type { SkillSetPlan } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import type { SkillLibrary } from '../library.ts';
import { findConflicts } from './conflicts.ts';
import { orderSet, type SetSkill } from './order.ts';

// allowed: the skills this project may hand a session; anything else sent is reported missing, never planned.
export function planSet(library: SkillLibrary, ids: string[], allowed: ReadonlySet<string>, keepOrder = false): SkillSetPlan {
  const config: Config = library.config;
  const skills: SetSkill[] = [];
  const missing: string[] = [];
  for (const id of [...new Set(ids)]) {
    const s = allowed.has(id) ? library.find(id) : undefined;
    if (!s) { missing.push(id); continue; }
    skills.push({ id: s.id, name: s.name, description: s.description, body: library.graphEntry(s).body });
  }
  const ordered = orderSet(skills, { stageOrder: config.skillSetStageOrder, quoteChars: config.skillSetQuoteChars });
  const steps = keepOrder ? skills.map((s, at) => {
    const proposed = ordered.findIndex((o) => o.id === s.id);
    const step = ordered[proposed];
    return proposed === at ? step : { ...step, basis: 'person' as const, reason: `placed here by you; ERZA proposed step ${proposed + 1} (${step.reason})` };
  }) : ordered;
  const conflicts = findConflicts(skills, { overlap: config.skillSetOverlap, ruleShared: config.skillSetRuleShared, quoteChars: config.skillSetQuoteChars, maxReported: config.skillSetConflictLimit });
  return { steps, conflicts, missing };
}
