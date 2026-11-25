import fs from 'node:fs';
import type { SkillSummary } from '../../../../contracts/api.ts';
import type { SkillLibrary } from './library.ts';
import type { SkillPins } from './pins.ts';
import { fingerprintOf, reviewSkill } from './review.ts';

export interface SkillHealth {
  enabled: number;
  missing: { projectId: string; skillId: string }[];
  changed: { projectId: string; skill: string }[];
  specWarnings: { skill: string; warnings: string[] }[];
}

// What is enabled across projects and whether it still matches what was approved. Reads skill files; no model or network.
export function skillHealth(library: SkillLibrary, pins: SkillPins, projects: { id: string; enabledSkills: string[] }[]): SkillHealth {
  const health: SkillHealth = { enabled: 0, missing: [], changed: [], specWarnings: [] };
  const reviewed = new Map<string, SkillSummary>();
  for (const p of projects) {
    for (const id of p.enabledSkills) {
      const skill = library.find(id);
      if (!skill) { health.missing.push({ projectId: p.id, skillId: id }); continue; }
      const pin = pins.get(p.id, id);
      if (pin && fingerprintOf(skill, library.config) !== pin.fingerprint) health.changed.push({ projectId: p.id, skill: skill.name });
      reviewed.set(id, skill);
    }
  }
  health.enabled = reviewed.size;
  for (const skill of reviewed.values()) {
    if (!fs.existsSync(skill.path)) continue;
    const { warnings } = reviewSkill(skill, library.config);
    if (warnings.length) health.specWarnings.push({ skill: skill.name, warnings });
  }
  return health;
}
