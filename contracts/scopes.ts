import type { PersonaDeniable } from './personas.ts';

export const SCOPE_LEVELS = ['default', 'company', 'personal', 'project', 'persona'] as const;
export type ScopeLevel = (typeof SCOPE_LEVELS)[number];
export const SCOPE_BEHAVIOURS = ['preference', 'limit', 'grant'] as const;
export type ScopeBehaviour = (typeof SCOPE_BEHAVIOURS)[number];
// lockedBy: a wider level fixed the value; Change and Reset are off below it.
export interface Sourced<T> { value: T; from: ScopeLevel; lockedBy?: ScopeLevel }
// null: every project. A list: only those. Empty: none.
export type ProjectLinks = string[] | null;

export interface PersonaOverlay { extra: string; profileId: string | null; denies: PersonaDeniable[]; updatedAt: string }
export interface PersonaPlacement { projects: ProjectLinks; inProject: Record<string, PersonaOverlay> }

export const SCOPE_GROUPS = ['team', 'spend', 'knowledge', 'connections', 'board', 'safety'] as const;
export type ScopeGroup = (typeof SCOPE_GROUPS)[number];
export interface ScopedValue {
  id: string; group: ScopeGroup; label: string; behaviour: ScopeBehaviour;
  shown: string;
  inherited: string | null;
  from: ScopeLevel; lockedBy?: ScopeLevel;
  link: string;
  reset: boolean;
  risk?: 'loosens' | 'loosensRisky';
}
export interface ProjectScope { projectId: string; values: ScopedValue[]; unread: string[] }

export const LIMIT_KEYS = ['monthlyUsdCap', 'allowedModels', 'dataGuard'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export interface ProjectLimits {
  limits: Record<string, Sourced<unknown>>;
  own: object;
  defaultBudgetUsd: number | null;
}
export interface LimitsPatch { monthlyUsdCap?: number; allowedModels?: string[] | null; dataGuard?: { on?: boolean; mode?: 'block' | 'warn' }; confirmLoosen?: boolean }

// Settings keys a project may set for itself, each with the projects that do.
export interface ProjectValuesResponse { values: Record<string, { id: string; name: string }[]> }
