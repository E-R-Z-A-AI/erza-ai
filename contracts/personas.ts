// A persona: who an agent is for a kind of work, run on one agent profile. It only ever narrows what that agent may do.
// Reading cannot be denied: every runtime reads on its own, so the restriction would be prompt text and nothing more.
import type { PersonaCeiling } from './personas-v2.ts';
import type { PersonaPlacement } from './scopes.ts';

export const PERSONA_DENIABLE = ['write', 'shell', 'network', 'external'] as const;
export type PersonaDeniable = (typeof PERSONA_DENIABLE)[number];
// How a restriction is kept: the runtime asks ERZA before acting, or the work runs in a disposable copy of the project.
export type PersonaEnforcement = 'approvals' | 'copy';
// instructionsFile: a file read again at every session start, after the instructions typed here, so long instructions live
// where they are edited. next: the persona its finished work is handed to, such as a reviewer after a builder.
export interface PersonaFieldsV1 { name: string; instructions: string; instructionsFile: string | null; profileId: string; denies: PersonaDeniable[]; budgetUsdPerMonth: number | null; next: string | null }
export type PersonaFields = PersonaFieldsV1;
export interface Persona extends PersonaFieldsV1 { id: string; createdAt: string; updatedAt: string }
// monthSpendUsd: what its sessions spent since the first of the month; turns with no reported cost add nothing.
export interface PersonaListItem extends Persona { monthSpendUsd: number; sessions: number; placement?: PersonaPlacement; enforcedBy?: PersonaEnforcement | null }
// What a session keeps of its persona, so a later edit or removal never widens a session already running.
export interface SessionPersona { id: string; name: string; denies: PersonaDeniable[]; revision?: number; compiledSha?: string; ceiling?: PersonaCeiling | null; budgetUsdPerMonth?: number | null; seat?: string }

// A persona's one-line job: the first line under "## Role", else its first line of prose, without markdown marks.
export function roleLine(instructions: string, max = 140): string {
  const lines = instructions.split(/\r?\n/).map((l) => l.trim());
  const at = lines.findIndex((l) => /^#+\s*role\b/i.test(l));
  const line = (at >= 0 ? lines.slice(at + 1) : lines).find((l) => l && !l.startsWith('#')) ?? '';
  const plain = line.replace(/^[-*>\s]+/, '').replace(/[*_`]/g, '').trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}
