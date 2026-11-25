import { MY_RULE_THEN, MY_RULE_WHEN, TASK_KINDS, WORK_SIZES, type MyRule, type PolicyPatch, type PolicyProblem, type RoutingLevel, type RoutingPolicy } from '../../../../../contracts/api.ts';
import { applyPatch } from './merge.ts';
import { rankOf, ruleTier } from './tiers.ts';

export const RULE_KEYS = ['kinds', 'critical', 'risk', 'doneGate', 'attended', 'domain', 'group', 'source'] as const;
const TIERS_MIN = 2;
const TIERS_MAX = 8;

export interface ValidateContext { profileIds: Set<string>; effortProfiles: Set<string>; availableTiers: Set<string>; myRulesMax: number; ruleTextChars: number; instructionsMaxChars: number }
export interface Validated { errors: PolicyProblem[]; warnings: PolicyProblem[]; next: RoutingPolicy; loosened: string[] }

const problem = (rule: string, message: string): PolicyProblem => ({ rule, message });
const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;

function used(p: RoutingPolicy): string[] {
  return [
    ...TASK_KINDS.map((k) => p.kinds[k].floor), ...TASK_KINDS.flatMap((k) => WORK_SIZES.map((s) => p.table[k][s])),
    ...p.rules.flatMap((r) => (r.minTier ? (typeof r.minTier === 'string' ? [r.minTier] : Object.values(r.minTier)) : [])),
  ];
}

export function lowers(shipped: RoutingPolicy, next: RoutingPolicy): string[] {
  const out: string[] = [];
  for (const kind of TASK_KINDS) if (rankOf(next, next.kinds[kind].floor) < rankOf(shipped, shipped.kinds[kind].floor)) out.push(`the floor for ${kind} work`);
  for (const was of shipped.rules) {
    const now = next.rules.find((r) => r.id === was.id);
    if (was.on && !now?.on) { out.push(`the rule "${was.id}" is switched off`); continue; }
    for (const kind of TASK_KINDS) {
      const a = ruleTier(was, kind);
      const b = now ? ruleTier(now, kind) : null;
      if (a && (!b || rankOf(next, b) < rankOf(shipped, a))) { out.push(`the minimum tier of the rule "${was.id}"`); break; }
    }
  }
  return [...new Set(out)];
}

const texts = (v: unknown, max: number): boolean => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= max);

// The person's own rules are data from outside: every field is checked before it can reach a decision.
export function checkMyRules(rules: unknown, tiers: string[], ctx: ValidateContext, errors: PolicyProblem[], warnings: PolicyProblem[]): void {
  if (rules === undefined) return;
  if (!Array.isArray(rules)) { errors.push(problem('V10', 'Your rules must be a list.')); return; }
  if (rules.length > ctx.myRulesMax) errors.push(problem('V10', `Keep at most ${ctx.myRulesMax} rules of your own.`));
  const ids = new Set<string>();
  for (const raw of rules as MyRule[]) {
    const name = typeof raw?.text === 'string' ? raw.text : String(raw?.id ?? '?');
    const bad = (message: string) => errors.push(problem('V10', `Your rule "${name.slice(0, ctx.ruleTextChars)}": ${message}`));
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id || raw.id.length > ctx.ruleTextChars || ids.has(raw.id)) { bad('needs its own id.'); continue; }
    ids.add(raw.id);
    if (typeof raw.text !== 'string' || !raw.text.trim() || raw.text.length > ctx.ruleTextChars) bad(`needs a name of at most ${ctx.ruleTextChars} characters.`);
    if (raw.from !== undefined && raw.from !== 'instructions') bad('says where it came from in a way routing does not know.');
    const when = raw.when && typeof raw.when === 'object' ? raw.when : null;
    const keys = when ? Object.keys(when) : [];
    if (!keys.length) bad('says when it applies: a kind, a domain, words or a size.');
    for (const key of keys) if (!(MY_RULE_WHEN as readonly string[]).includes(key)) bad(`uses "${key}", which routing does not know.`);
    if (when?.kinds !== undefined && !(texts(when.kinds, ctx.ruleTextChars) && when.kinds.every((k) => (TASK_KINDS as readonly string[]).includes(k)))) bad(`kinds must come from ${TASK_KINDS.join(', ')}.`);
    if (when?.sizes !== undefined && !(texts(when.sizes, ctx.ruleTextChars) && when.sizes.every((k) => (WORK_SIZES as readonly string[]).includes(k)))) bad(`sizes must come from ${WORK_SIZES.join(', ')}.`);
    for (const key of ['words', 'domain'] as const) if (when?.[key] !== undefined && !texts(when[key], ctx.ruleTextChars)) bad(`${key} must be a list of short words.`);
    const then = raw.then && typeof raw.then === 'object' ? raw.then : null;
    const acts = then ? Object.keys(then) : [];
    if (acts.length !== 1 || !(MY_RULE_THEN as readonly string[]).includes(acts[0]!)) { bad('does one thing: a tier, an agent or a persona.'); continue; }
    const value = then![acts[0] as keyof MyRule['then']];
    if (typeof value !== 'string' || !value || value.length > ctx.ruleTextChars) bad(`names no ${acts[0]}.`);
    else if (then!.tier !== undefined && !tiers.includes(value)) bad(`the tier "${value}" is not in the list of tiers.`);
    else if (then!.agent !== undefined && !ctx.profileIds.has(value)) warnings.push(problem('V7', `"${value}" in your rule "${name}" is not an agent profile, so the rule is skipped.`));
  }
}

// Refusals stop a save; warnings only inform. `parent` is the policy the patch lands on, `shipped` the one that ships.
export function validatePatch(level: RoutingLevel, patch: PolicyPatch, parent: RoutingPolicy, shipped: RoutingPolicy, ctx: ValidateContext): Validated {
  const errors: PolicyProblem[] = [];
  const warnings: PolicyProblem[] = [];
  const lower = level !== 'settings';
  for (const r of patch.rules ?? []) for (const key of Object.keys(r.when ?? {})) if (!(RULE_KEYS as readonly string[]).includes(key)) errors.push(problem('V4', `The rule "${r.id}" uses "${key}", which routing does not know.`));
  for (const [kind, k] of Object.entries(patch.kinds ?? {})) if (k?.effort && !ctx.effortProfiles.has(k.effort)) errors.push(problem('V9', `The effort profile "${k.effort}" for ${kind} work does not exist.`));
  for (const r of patch.rules ?? []) if (r.effort && !ctx.effortProfiles.has(r.effort)) errors.push(problem('V9', `The effort profile "${r.effort}" in the rule "${r.id}" does not exist.`));
  const numbers = [...Object.values(patch.reviewMinutes ?? {}), ...Object.values(patch.typicalTokens ?? {}).flatMap((s) => Object.values(s ?? {}).flatMap((t) => [t?.in, t?.out]))];
  if (numbers.some((n) => n !== undefined && !positive(n))) errors.push(problem('V8', 'Prices, token counts and minutes must be positive numbers.'));
  for (const [kind, ids] of Object.entries(patch.prefer ?? {})) for (const id of ids ?? []) if (!ctx.profileIds.has(id)) warnings.push(problem('V7', `"${id}" in the order for ${kind} work is not an agent profile, so it is ignored.`));
  for (const id of patch.executors?.allow ?? []) if (!ctx.profileIds.has(id)) warnings.push(problem('V7', `"${id}" is not an agent profile, so it is ignored.`));

  const next = applyPatch(parent, patch, lower);
  checkMyRules(patch.myRules, next.tiers, ctx, errors, warnings);
  if (patch.instructions !== undefined && (typeof patch.instructions !== 'string' || patch.instructions.length > ctx.instructionsMaxChars)) errors.push(problem('V10', `Your instructions must be text of at most ${ctx.instructionsMaxChars} characters.`));
  if (lower) {
    const dropped = lowers(parent, applyPatch(parent, patch, false));
    if (dropped.length || patch.tiers) errors.push(problem('V5', `A ${level === 'projects' ? 'project' : 'persona'} can only make quality rules stricter. Change this in Settings: ${dropped.join(', ') || 'the tiers'}.`));
  }
  if (next.tiers.length < TIERS_MIN || next.tiers.length > TIERS_MAX || new Set(next.tiers).size !== next.tiers.length) errors.push(problem('V1', `Use ${TIERS_MIN} to ${TIERS_MAX} different tiers.`));
  const unknown = [...new Set(used(next))].filter((t) => rankOf(next, t) < 0);
  if (unknown.length) errors.push(problem('V1', `The tier "${unknown[0]}" is not in the list of tiers.`));
  else for (const kind of TASK_KINDS) for (const size of WORK_SIZES) {
    if (rankOf(next, next.table[kind][size]) < rankOf(next, next.kinds[kind].floor)) errors.push(problem('V2', `For ${kind} work, size ${size} is below its floor (${next.kinds[kind].floor}).`));
  }
  if (!errors.length) {
    for (const kind of TASK_KINDS) {
      const floor = next.kinds[kind].floor;
      if (!next.tiers.slice(rankOf(next, floor)).some((t) => ctx.availableTiers.has(t))) warnings.push(problem('V6', `No agent is ready at ${floor} or above, so ${kind} work will ask you.`));
    }
  }
  return { errors, warnings, next, loosened: level === 'settings' && !errors.length ? lowers(shipped, next) : [] };
}
