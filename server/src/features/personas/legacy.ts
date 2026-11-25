import path from 'node:path';
import { PERSONA_DENIABLE, roleLine, type PersonaDeniable, type PersonaFieldsV1, type PersonaV2, type PersonaV2Fields } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';

type Limits = Pick<Config, 'agentFieldChars' | 'personaInstructionChars'>;

export function validPersonaV1(raw: Record<string, unknown>, config: Limits): PersonaFieldsV1 {
  const text = (key: string, limit: number, required: boolean): string => {
    const v = raw[key] ?? '';
    if (typeof v !== 'string') throw new HttpError(`${key} must be text.`);
    const t = v.trim();
    if (required && !t) throw new HttpError(`${key} is required.`);
    if (t.length > limit) throw new HttpError(`${key} is longer than ${limit} characters.`);
    return t;
  };
  const denies = raw.denies ?? [];
  if (!Array.isArray(denies) || !denies.every((d) => PERSONA_DENIABLE.includes(d as PersonaDeniable))) throw new HttpError(`denies must list some of ${PERSONA_DENIABLE.join(', ')}.`);
  const file = raw.instructionsFile ?? null;
  if (file !== null && (typeof file !== 'string' || (file.trim() && !path.isAbsolute(file.trim())))) throw new HttpError('instructionsFile must be the full path of a file, or empty.');
  const next = raw.next ?? null;
  if (next !== null && typeof next !== 'string') throw new HttpError('next must be a persona id, or null.');
  const budget = raw.budgetUsdPerMonth ?? null;
  if (budget !== null && (typeof budget !== 'number' || !Number.isFinite(budget) || budget <= 0)) throw new HttpError('budgetUsdPerMonth must be a positive number of dollars, or null for none.');
  return {
    name: text('name', config.agentFieldChars, true), instructions: text('instructions', config.personaInstructionChars, false),
    instructionsFile: typeof file === 'string' && file.trim() ? file.trim() : null,
    profileId: text('profileId', config.agentFieldChars, true), denies: PERSONA_DENIABLE.filter((d) => denies.includes(d)), budgetUsdPerMonth: budget as number | null,
    next: typeof next === 'string' && next ? next : null,
  };
}

export const emptyPicked = <T extends string>(): { picks: T[]; other: string[] } => ({ picks: [], other: [] });

export function fieldsFromV1(v1: PersonaFieldsV1): PersonaV2Fields {
  return {
    identity: { name: v1.name, symbol: null, purpose: roleLine(v1.instructions) },
    personality: { traits: emptyPicked(), thinking: null, tone: null, language: 'auto', values: emptyPicked(), pushesBack: emptyPicked(), freeText: v1.instructions },
    instructionsFile: v1.instructionsFile, profileId: v1.profileId,
    skills: { library: [], own: [] }, tools: { mcp: [], connectors: [] }, knowledge: { sources: [], learn: false },
    limits: { denies: v1.denies, budgetUsdPerMonth: v1.budgetUsdPerMonth, ceiling: null }, next: v1.next,
  };
}

export function migratePersona(v1: PersonaFieldsV1 & { id: string; createdAt: string; updatedAt: string }): PersonaV2 {
  return { id: v1.id, schemaVersion: 2, revision: 1, ...fieldsFromV1(v1), createdAt: v1.createdAt, updatedAt: v1.updatedAt };
}
