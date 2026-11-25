import { randomUUID } from 'node:crypto';
import type { PersonaCheck, PersonaTestPrompt, PersonaTestPromptFields, PersonaTestRun } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { HttpError } from '../../../shared/http.ts';
import { stripHidden } from '../../../shared/scan.ts';
import type { Store } from '../../../shared/store.ts';

const FILE = 'personas-tests.json';
type Limits = Pick<Config, 'agentFieldChars' | 'personaTests' | 'personaTestChecks' | 'personaTestPromptChars' | 'personaTestReplyChars'>;
interface Held { prompts: PersonaTestPrompt[]; runs: PersonaTestRun[] }

function text(raw: unknown, at: string, limit: number): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new HttpError(`${at} is required text.`);
  if (raw.length > limit) throw new HttpError(`${at} is longer than ${limit} characters.`);
  if (stripHidden(raw).removed) throw new HttpError(`${at} holds hidden characters.`);
  return raw.trim();
}

function check(raw: unknown, at: string, l: Limits): PersonaCheck {
  if (!raw || typeof raw !== 'object') throw new HttpError(`${at} must be a check.`);
  const c = raw as Record<string, unknown>;
  switch (c.kind) {
    case 'contains': case 'not-contains': return { kind: c.kind, text: text(c.text, `${at}.text`, l.agentFieldChars) };
    case 'judge': return { kind: 'judge', question: text(c.question, `${at}.question`, l.agentFieldChars) };
    case 'language':
      if (c.is !== 'en' && c.is !== 'ar') throw new HttpError(`${at}.is must be en or ar.`);
      return { kind: 'language', is: c.is };
    case 'max-chars':
      if (!Number.isInteger(c.chars) || (c.chars as number) < 1 || (c.chars as number) > l.personaTestReplyChars) throw new HttpError(`${at}.chars must be a whole number from 1 to ${l.personaTestReplyChars}.`);
      return { kind: 'max-chars', chars: c.chars as number };
    default: throw new HttpError(`${at}.kind must be contains, not-contains, language, max-chars or judge.`);
  }
}

export function validPrompts(raw: unknown, l: Limits): (PersonaTestPromptFields & { id?: string })[] {
  if (!Array.isArray(raw)) throw new HttpError('prompts must be a list.');
  if (raw.length > l.personaTests) throw new HttpError(`A persona keeps at most ${l.personaTests} test prompts (ACC_PERSONA_TESTS).`);
  return raw.map((r, i) => {
    const p = (r ?? {}) as Record<string, unknown>;
    const checks = Array.isArray(p.checks) ? p.checks : [];
    if (!checks.length) throw new HttpError(`prompts[${i}] needs at least one check.`);
    if (checks.length > l.personaTestChecks) throw new HttpError(`prompts[${i}] has more than ${l.personaTestChecks} checks (ACC_PERSONA_TEST_CHECKS).`);
    return {
      ...(typeof p.id === 'string' ? { id: p.id } : {}),
      title: text(p.title, `prompts[${i}].title`, l.agentFieldChars), prompt: text(p.prompt, `prompts[${i}].prompt`, l.personaTestPromptChars),
      checks: checks.map((c, j) => check(c, `prompts[${i}].checks[${j}]`, l)),
    };
  });
}

export class PersonaTestStore {
  private held: Held;
  private readonly store: Store;
  constructor(store: Store) {
    this.store = store;
    try { this.held = store.readJson<Held>(FILE, { prompts: [], runs: [] }); } catch { this.held = { prompts: [], runs: [] }; store.quarantine(FILE); }
  }

  prompts(personaId: string): PersonaTestPrompt[] { return this.held.prompts.filter((p) => p.personaId === personaId); }
  lastRuns(personaId: string): PersonaTestRun[] {
    const ids = new Set(this.prompts(personaId).map((p) => p.id));
    return this.held.runs.filter((r) => ids.has(r.promptId));
  }

  replace(personaId: string, fields: (PersonaTestPromptFields & { id?: string })[]): PersonaTestPrompt[] {
    const mine = this.prompts(personaId);
    const next = fields.map((f): PersonaTestPrompt => {
      const kept = mine.find((p) => p.id === f.id);
      return { id: kept?.id ?? randomUUID(), personaId, title: f.title, prompt: f.prompt, checks: f.checks, createdAt: kept?.createdAt ?? new Date().toISOString() };
    });
    const live = new Set(next.map((p) => p.id));
    this.held = { prompts: [...this.held.prompts.filter((p) => p.personaId !== personaId), ...next], runs: this.held.runs.filter((r) => !mine.some((p) => p.id === r.promptId) || live.has(r.promptId)) };
    this.save();
    return next;
  }

  record(runs: PersonaTestRun[]): void {
    const ids = new Set(runs.map((r) => r.promptId));
    this.held = { ...this.held, runs: [...this.held.runs.filter((r) => !ids.has(r.promptId)), ...runs] };
    this.save();
  }

  forget(personaId: string): void {
    const gone = new Set(this.prompts(personaId).map((p) => p.id));
    this.held = { prompts: this.held.prompts.filter((p) => p.personaId !== personaId), runs: this.held.runs.filter((r) => !gone.has(r.promptId)) };
    this.save();
  }

  private save(): void { this.store.writeJson(FILE, this.held); }
}
