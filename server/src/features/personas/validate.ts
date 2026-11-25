import path from 'node:path';
import {
  PERSONA_DENIABLE, PERSONA_LANGUAGES, PERSONA_PUSHBACKS, PERSONA_THINKING, PERSONA_TONES, PERSONA_TRAITS, PERSONA_VALUES,
  type PersonaDeniable, type PersonaV2Fields, type Picked,
} from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { stripHidden } from '../../shared/scan.ts';
import { emptyPicked } from './legacy.ts';

export type PersonaLimitsConfig = Pick<Config, 'agentFieldChars' | 'personaInstructionChars' | 'personaItemChars' | 'personaListItems' | 'personaOwnSkills' | 'personaSkillChars'>;
// An own skill's id names its folder on disk, so it is a short slug and nothing else.
const SKILL_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
type Obj = Record<string, unknown>;

const KEYS = ['identity', 'personality', 'instructionsFile', 'profileId', 'skills', 'tools', 'knowledge', 'limits', 'next'];
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
const NUL_ESC = /[\u0000\u001B]/;

const obj = (v: unknown, at: string): Obj => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(`${at} must be an object.`);
  return v as Obj;
};
const known = (o: Obj, allowed: string[], at: string) => {
  const extra = Object.keys(o).find((k) => !allowed.includes(k));
  if (extra) throw new HttpError(`${at}: unknown field ${extra}.`);
};

export function clean(raw: unknown, at: string, limit: number, opts: { required?: boolean; lines?: boolean } = {}): string {
  if (raw === undefined || raw === null) raw = '';
  if (typeof raw !== 'string') throw new HttpError(`${at} must be text.`);
  const t = raw.trim();
  if (opts.required && !t) throw new HttpError(`${at} is required.`);
  if (t.length > limit) throw new HttpError(`${at} is longer than ${limit} characters.`);
  if (stripHidden(t).removed) throw new HttpError(`${at} holds hidden characters, which a model would read and you cannot see.`);
  if (!opts.lines && CONTROL.test(t)) throw new HttpError(`${at} must be one line of plain text.`);
  if (opts.lines && NUL_ESC.test(t)) throw new HttpError(`${at} holds control characters.`);
  return t;
}

function picked<T extends string>(raw: unknown, ids: readonly T[], at: string, l: PersonaLimitsConfig): Picked<T> {
  if (raw === undefined) return emptyPicked<T>();
  const o = obj(raw, at);
  known(o, ['picks', 'other'], at);
  const picks = o.picks ?? [];
  const other = o.other ?? [];
  if (!Array.isArray(picks) || !picks.every((p): p is T => ids.includes(p as T))) throw new HttpError(`${at}.picks must list some of ${ids.join(', ')}.`);
  if (!Array.isArray(other)) throw new HttpError(`${at}.other must be a list of short phrases.`);
  if (other.length > l.personaListItems || picks.length > l.personaListItems) throw new HttpError(`${at} has more than ${l.personaListItems} items (ACC_PERSONA_LIST_ITEMS).`);
  return { picks: ids.filter((id) => picks.includes(id)), other: other.map((x, i) => clean(x, `${at}.other[${i}]`, l.personaItemChars)).filter(Boolean) };
}

function oneOf<T extends string>(raw: unknown, ids: readonly T[], at: string): T | null {
  if (raw === undefined || raw === null) return null;
  if (!ids.includes(raw as T)) throw new HttpError(`${at} must be one of ${ids.join(', ')}.`);
  return raw as T;
}

// A binding not built yet: only its empty form is accepted, so nothing is stored that no session would honour.
function mustBeEmpty(raw: unknown, at: string, shape: Obj) {
  if (raw === undefined) return;
  const o = obj(raw, at);
  known(o, Object.keys(shape), at);
  for (const [k, zero] of Object.entries(shape)) if (o[k] !== undefined && JSON.stringify(o[k]) !== JSON.stringify(zero)) throw new HttpError(`${at}.${k} cannot be set yet.`);
}

// A list of ids, each one line, deduplicated in the order given.
function ids(raw: unknown, at: string, l: PersonaLimitsConfig, idOf: (x: unknown) => unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new HttpError(`${at} must be a list.`);
  if (raw.length > l.personaListItems) throw new HttpError(`${at} has more than ${l.personaListItems} items (ACC_PERSONA_LIST_ITEMS).`);
  return [...new Set(raw.map((x, i) => clean(idOf(x), `${at}[${i}]`, l.agentFieldChars, { required: true })))];
}

function ownSkills(raw: unknown, l: PersonaLimitsConfig): PersonaV2Fields['skills']['own'] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new HttpError('skills.own must be a list.');
  if (raw.length > l.personaOwnSkills) throw new HttpError(`skills.own has more than ${l.personaOwnSkills} skills (ACC_PERSONA_OWN_SKILLS).`);
  const out = raw.map((x, i) => {
    const at = `skills.own[${i}]`;
    const o = obj(x, at);
    known(o, ['id', 'name', 'description', 'body'], at);
    const id = clean(o.id, `${at}.id`, l.personaItemChars, { required: true });
    if (!SKILL_ID.test(id)) throw new HttpError(`${at}.id must be lowercase letters, digits and dashes.`);
    const body = clean(o.body, `${at}.body`, l.personaSkillChars, { required: true, lines: true });
    if (redactSecrets(body).redacted) throw new HttpError(`${at}.body holds what looks like a secret. Keep keys out of a skill.`);
    return { id, name: clean(o.name, `${at}.name`, l.personaItemChars, { required: true }), description: clean(o.description, `${at}.description`, l.agentFieldChars), body };
  });
  if (new Set(out.map((s) => s.id)).size !== out.length) throw new HttpError('skills.own has two skills with the same id.');
  return out;
}

export function validPersonaV2(raw: Obj, config: PersonaLimitsConfig): PersonaV2Fields {
  known(raw, KEYS, 'persona');
  const identity = obj(raw.identity, 'identity');
  known(identity, ['name', 'symbol', 'purpose'], 'identity');
  const p = obj(raw.personality ?? {}, 'personality');
  known(p, ['traits', 'thinking', 'tone', 'language', 'values', 'pushesBack', 'freeText'], 'personality');
  const lim = obj(raw.limits ?? {}, 'limits');
  known(lim, ['denies', 'budgetUsdPerMonth', 'ceiling'], 'limits');
  const skills = obj(raw.skills ?? {}, 'skills');
  known(skills, ['library', 'own'], 'skills');
  const tools = obj(raw.tools ?? {}, 'tools');
  known(tools, ['mcp', 'connectors'], 'tools');
  mustBeEmpty({ connectors: tools.connectors }, 'tools', { connectors: [] });
  const knowledge = obj(raw.knowledge ?? {}, 'knowledge');
  known(knowledge, ['sources', 'learn'], 'knowledge');
  mustBeEmpty({ sources: knowledge.sources }, 'knowledge', { sources: [] });
  if (knowledge.learn !== undefined && typeof knowledge.learn !== 'boolean') throw new HttpError('knowledge.learn must be true or false.');
  if (lim.ceiling !== undefined && lim.ceiling !== null) throw new HttpError('limits.ceiling cannot be set yet.');

  const denies = lim.denies ?? [];
  if (!Array.isArray(denies) || !denies.every((d) => PERSONA_DENIABLE.includes(d as PersonaDeniable))) throw new HttpError(`limits.denies must list some of ${PERSONA_DENIABLE.join(', ')}.`);
  const budget = lim.budgetUsdPerMonth ?? null;
  if (budget !== null && (typeof budget !== 'number' || !Number.isFinite(budget) || budget <= 0)) throw new HttpError('limits.budgetUsdPerMonth must be a positive number of dollars, or null for none.');
  const file = raw.instructionsFile ?? null;
  if (file !== null && (typeof file !== 'string' || (file.trim() && !path.isAbsolute(file.trim())))) throw new HttpError('instructionsFile must be the full path of a file, or empty.');
  const next = raw.next ?? null;
  if (next !== null && typeof next !== 'string') throw new HttpError('next must be a persona id, or null.');
  const symbol = clean(identity.symbol, 'identity.symbol', config.personaItemChars);

  return {
    identity: { name: clean(identity.name, 'identity.name', config.personaItemChars, { required: true }), symbol: symbol || null, purpose: clean(identity.purpose, 'identity.purpose', config.agentFieldChars) },
    personality: {
      traits: picked(p.traits, PERSONA_TRAITS, 'personality.traits', config),
      thinking: oneOf(p.thinking, PERSONA_THINKING, 'personality.thinking'),
      tone: oneOf(p.tone, PERSONA_TONES, 'personality.tone'),
      language: oneOf(p.language, PERSONA_LANGUAGES, 'personality.language') ?? 'auto',
      values: picked(p.values, PERSONA_VALUES, 'personality.values', config),
      pushesBack: picked(p.pushesBack, PERSONA_PUSHBACKS, 'personality.pushesBack', config),
      freeText: clean(p.freeText, 'personality.freeText', config.personaInstructionChars, { lines: true }),
    },
    instructionsFile: typeof file === 'string' && file.trim() ? file.trim() : null,
    profileId: clean(raw.profileId, 'profileId', config.agentFieldChars, { required: true }),
    skills: { library: ids(skills.library, 'skills.library', config, (x) => { const o = obj(x, 'skills.library[]'); known(o, ['skillId'], 'skills.library[]'); return o.skillId; }).map((skillId) => ({ skillId })), own: ownSkills(skills.own, config) },
    tools: { mcp: ids(tools.mcp, 'tools.mcp', config, (x) => x), connectors: [] }, knowledge: { sources: [], learn: knowledge.learn === true },
    limits: { denies: PERSONA_DENIABLE.filter((d) => denies.includes(d)), budgetUsdPerMonth: budget as number | null, ceiling: null },
    next: typeof next === 'string' && next ? next : null,
  };
}
