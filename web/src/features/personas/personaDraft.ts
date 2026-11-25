import type { PersonaPreset, PersonaV2Fields, PersonaV2Wire } from '../../../../contracts/api.ts';

export type Draft = PersonaV2Fields;

const none = <T extends string>() => ({ picks: [] as T[], other: [] as string[] });

export const blankDraft = (profileId: string): Draft => ({
  identity: { name: '', symbol: null, purpose: '' },
  personality: { traits: none(), thinking: null, tone: null, language: 'auto', values: none(), pushesBack: none(), freeText: '' },
  instructionsFile: null, profileId,
  skills: { library: [], own: [] }, tools: { mcp: [], connectors: [] }, knowledge: { sources: [], learn: false },
  limits: { denies: [], budgetUsdPerMonth: null, ceiling: null }, next: null,
});

export const draftOf = (p: PersonaV2Wire): Draft => ({
  identity: p.identity, personality: p.personality, instructionsFile: p.instructionsFile, profileId: p.profileId,
  skills: p.skills, tools: p.tools, knowledge: p.knowledge, limits: p.limits, next: p.next,
});

export const draftFromPreset = (preset: PersonaPreset, profileId: string): Draft => structuredClone({ ...preset.fields, profileId });

export const sameDraft = (a: Draft, b: Draft): boolean => JSON.stringify(a) === JSON.stringify(b);

export const wordsOf = (id: string): string => id.replace(/-/g, ' ');

// The id names the skill's folder, so it keeps to what the server accepts: lowercase letters, digits and dashes.
export const skillIdOf = (name: string, taken: string[]): string => {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'skill';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
};
