import type { Persona, PersonaDeniable, PersonaEnforcement } from './personas.ts';
import type { PersonaPlacement } from './scopes.ts';

export const PERSONA_TRAITS = ['direct', 'careful', 'curious', 'skeptical', 'pragmatic', 'thorough', 'concise', 'patient', 'bold', 'methodical'] as const;
export const PERSONA_THINKING = ['step-by-step', 'first-principles', 'test-first', 'risk-first', 'evidence-first', 'explore-then-decide'] as const;
export const PERSONA_TONES = ['plain', 'formal', 'friendly', 'blunt', 'warm', 'neutral'] as const;
// auto: answer in the language of the person's last message, so English and Arabic both stay natural.
export const PERSONA_LANGUAGES = ['auto', 'en', 'ar'] as const;
export const PERSONA_VALUES = ['correctness', 'simplicity', 'safety', 'speed', 'clarity', 'evidence', 'user-control'] as const;
export const PERSONA_PUSHBACKS = ['scope-creep', 'untested-change', 'vague-request', 'unsafe-action', 'unverified-claim', 'over-engineering'] as const;

// picks: allowed ids. other: short free phrases where no id fits.
export interface Picked<T extends string> { picks: T[]; other: string[] }

export interface PersonaIdentity { name: string; symbol: string | null; purpose: string }

export interface PersonaPersonality {
  traits: Picked<(typeof PERSONA_TRAITS)[number]>;
  thinking: (typeof PERSONA_THINKING)[number] | null;
  tone: (typeof PERSONA_TONES)[number] | null;
  language: (typeof PERSONA_LANGUAGES)[number];
  values: Picked<(typeof PERSONA_VALUES)[number]>;
  pushesBack: Picked<(typeof PERSONA_PUSHBACKS)[number]>;
  freeText: string;
}

// Tightens only: the most this persona may reach. Stored and snapshotted now; the resolver enforces it with the permission manifest.
export interface PersonaCeiling { connections: string[]; hosts: string[]; secrets: string[]; paths: string[]; risky: string[]; code: boolean }

export interface PersonaLimits { denies: PersonaDeniable[]; budgetUsdPerMonth: number | null; ceiling: PersonaCeiling | null }

export interface SkillBinding { library: { skillId: string }[]; own: { id: string; name: string; description: string; body: string }[] }
export interface ToolBinding { mcp: string[]; connectors: string[] }
export interface KnowledgeBinding { sources: { sourceId: string }[]; learn: boolean }

export interface PersonaV2 {
  id: string;
  schemaVersion: 2;
  revision: number;
  identity: PersonaIdentity;
  personality: PersonaPersonality;
  instructionsFile: string | null;
  profileId: string;
  skills: SkillBinding;
  tools: ToolBinding;
  knowledge: KnowledgeBinding;
  limits: PersonaLimits;
  next: string | null;
  createdAt: string;
  updatedAt: string;
}
export type PersonaV2Fields = Omit<PersonaV2, 'id' | 'schemaVersion' | 'revision' | 'createdAt' | 'updatedAt'>;

// What the API sends: the v2 record plus the v1 fields every earlier reader still uses, for one release.
export type PersonaV2Wire = PersonaV2 & Pick<Persona, 'name' | 'instructions' | 'denies' | 'budgetUsdPerMonth'>;
export interface PersonaV2ListItem extends PersonaV2Wire { monthSpendUsd: number; sessions: number; placement: PersonaPlacement; enforcedBy: PersonaEnforcement | null }
// A saved persona that no longer passes validation: kept, never started, shown so the person can rebuild or remove it.
export interface FlaggedPersona { id: string; name: string; reason: string }
export interface PersonasResponse { personas: PersonaV2ListItem[]; flagged: FlaggedPersona[]; placementsUnread?: true }
export interface PersonaResponse { persona: PersonaV2Wire }

// What a learning proposal may change. It has no limits, tools, knowledge or denies field: those stay the person's (red line 10).
export const PERSONA_CHANGE_FIELDS = ['traits', 'thinking', 'tone', 'language', 'values', 'pushesBack', 'freeText'] as const;
export type PersonaChange =
  | { field: 'personality'; set: Partial<Pick<PersonaPersonality, (typeof PERSONA_CHANGE_FIELDS)[number]>> }
  | { field: 'skills'; add?: { skillId: string }[]; remove?: string[] }
  | { field: 'notes'; add: string[] };
export interface PersonaNote { id: string; text: string; at: string; proposalId: string | null }
export interface PersonaNotesResponse { notes: PersonaNote[]; learn: boolean; max: number }

export interface PersonaPreset { id: string; label: string; fields: Omit<PersonaV2Fields, 'profileId'>; suggestedSkills: string[] }
export interface PersonaPresetsResponse { presets: PersonaPreset[] }
export interface PersonaPreviewResponse { text: string; chars: number; limit: number }
export type PersonaTurn = { role: 'person' | 'persona'; text: string };
export interface PersonaTryResponse { reply: string }
