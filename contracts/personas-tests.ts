import type { PersonaV2Fields } from './personas-v2.ts';

export type PersonaCheck =
  | { kind: 'contains'; text: string }
  | { kind: 'not-contains'; text: string }
  | { kind: 'language'; is: 'en' | 'ar' }
  | { kind: 'max-chars'; chars: number }
  | { kind: 'judge'; question: string };

export interface PersonaTestPrompt { id: string; personaId: string; title: string; prompt: string; checks: PersonaCheck[]; createdAt: string }
export interface PersonaCheckResult { index: number; ok: boolean; detail: string }
export interface PersonaTestRun { promptId: string; revision: number; at: string; outcome: 'pass' | 'fail' | 'error'; checks: PersonaCheckResult[] }

export type PersonaTestPromptFields = Omit<PersonaTestPrompt, 'id' | 'personaId' | 'createdAt'>;
export interface PersonaTestsResponse { prompts: PersonaTestPrompt[]; lastRuns: PersonaTestRun[] }
export interface PersonaTestsRunRequest { draft: PersonaV2Fields; promptIds?: string[]; personaId?: string }
export interface PersonaTestsRunResponse { runs: PersonaTestRun[]; regressions: string[] }
