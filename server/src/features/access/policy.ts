import { PERSONA_DENIABLE, type PersonaDeniable } from '../../../../contracts/api.ts';

export interface Policy {
  // allow null: no allow-list set at any level yet.
  egressHosts: { allow: string[] | null; deny: string[] };
  monthlyUsdCap: number | null;
  allowedModels: string[] | null;
  deniedTiers: PersonaDeniable[];
  approvalRequired: string[];
  dataGuard: { on: boolean; mode: 'block' | 'warn' };
  locked: PolicyKey[];
}
export type PolicyKey = Exclude<keyof Policy, 'locked'>;
export const POLICY_KEYS: readonly PolicyKey[] = ['egressHosts', 'monthlyUsdCap', 'allowedModels', 'deniedTiers', 'approvalRequired', 'dataGuard'];

// The levels, highest first; settings are the defaults every install starts from.
export const POLICY_LEVELS = ['settings', 'organisation', 'scope', 'project', 'persona'] as const;
export type PolicyLevel = (typeof POLICY_LEVELS)[number];

export interface PolicyPatch {
  egressHosts?: { allow?: string[] | null; deny?: string[] };
  monthlyUsdCap?: number | null;
  allowedModels?: string[] | null;
  deniedTiers?: PersonaDeniable[];
  approvalRequired?: string[];
  dataGuard?: { on?: boolean; mode?: 'block' | 'warn' };
  locked?: PolicyKey[];
}
export interface PolicyLayer { level: PolicyLevel; policy: PolicyPatch }

// Where nothing is set: nothing allowed beyond today, nothing capped, every list open.
const OPEN: Policy = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, locked: [] };

const union = <T>(a: readonly T[], b: readonly T[] | undefined): T[] => [...new Set([...a, ...(b ?? [])])];
// null is "no list here", so it never widens what a level above allowed.
const intersect = (a: string[] | null, b: string[] | null | undefined): string[] | null => (b == null ? a : a === null ? [...new Set(b)] : a.filter((x) => b.includes(x)));
const minimum = (a: number | null, b: number | null | undefined): number | null => (b == null ? a : a === null ? b : Math.min(a, b));

const MERGE: { [K in PolicyKey]: (held: Policy[K], given: NonNullable<PolicyPatch[K]>) => Policy[K] } = {
  egressHosts: (held, given) => ({ allow: intersect(held.allow, given.allow), deny: union(held.deny, given.deny) }),
  monthlyUsdCap: (held, given) => minimum(held, given),
  allowedModels: (held, given) => intersect(held, given),
  deniedTiers: (held, given) => union(held, given),
  approvalRequired: (held, given) => union(held, given),
  dataGuard: (held, given) => ({ on: held.on || given.on === true, mode: held.mode === 'block' || given.mode === 'block' ? 'block' : 'warn' }),
};

// One pure merge: a lower level only tightens, and a key locked at a level ignores every level below it.
export function resolvePolicy(layers: readonly PolicyLayer[]): Policy {
  const order = (l: PolicyLayer) => POLICY_LEVELS.indexOf(l.level);
  const sorted = [...layers].sort((a, b) => order(a) - order(b));
  const out: Policy = structuredClone(OPEN);
  const locked = new Set<PolicyKey>();
  for (const { policy } of sorted) {
    for (const key of POLICY_KEYS) {
      const given = policy[key];
      if (given === undefined || locked.has(key)) continue;
      (out as unknown as Record<PolicyKey, unknown>)[key] = (MERGE[key] as (h: unknown, g: unknown) => unknown)(out[key], given);
    }
    for (const key of policy.locked ?? []) locked.add(key);
  }
  out.locked = [...locked];
  return out;
}

const strings = (v: unknown, field: string): string[] => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) throw new Error(`${field} must be a list of names.`);
  return [...new Set((v as string[]).map((x) => x.trim()))];
};
const list = (v: unknown, field: string): string[] | null => (v === null ? null : strings(v, field));

// What a stored or sent policy may hold; anything else is refused, never ignored.
export function parsePolicyPatch(raw: unknown): PolicyPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('A policy is an object of keys.');
  const r = raw as Record<string, unknown>;
  const unknown = Object.keys(r).filter((k) => !(POLICY_KEYS as readonly string[]).includes(k) && k !== 'locked');
  if (unknown.length) throw new Error(`Unknown policy keys: ${unknown.join(', ')}.`);
  const out: PolicyPatch = {};
  if (r.egressHosts !== undefined) {
    const e = r.egressHosts as Record<string, unknown> | null;
    if (!e || typeof e !== 'object') throw new Error('egressHosts must be { allow, deny }.');
    out.egressHosts = { ...(e.allow !== undefined ? { allow: list(e.allow, 'egressHosts.allow')?.map((h) => h.toLowerCase()) ?? null } : {}), ...(e.deny !== undefined ? { deny: strings(e.deny, 'egressHosts.deny').map((h) => h.toLowerCase()) } : {}) };
  }
  if (r.monthlyUsdCap !== undefined) {
    if (r.monthlyUsdCap !== null && (typeof r.monthlyUsdCap !== 'number' || !Number.isFinite(r.monthlyUsdCap) || r.monthlyUsdCap < 0)) throw new Error('monthlyUsdCap must be a number of dollars, 0 or more, or null.');
    out.monthlyUsdCap = r.monthlyUsdCap as number | null;
  }
  if (r.allowedModels !== undefined) out.allowedModels = list(r.allowedModels, 'allowedModels');
  if (r.deniedTiers !== undefined) {
    const tiers = strings(r.deniedTiers, 'deniedTiers');
    const bad = tiers.filter((t) => !(PERSONA_DENIABLE as readonly string[]).includes(t));
    if (bad.length) throw new Error(`deniedTiers takes ${PERSONA_DENIABLE.join(', ')}; not ${bad.join(', ')}.`);
    out.deniedTiers = tiers as PersonaDeniable[];
  }
  if (r.approvalRequired !== undefined) out.approvalRequired = strings(r.approvalRequired, 'approvalRequired');
  if (r.dataGuard !== undefined) {
    const d = r.dataGuard as Record<string, unknown> | null;
    if (!d || typeof d !== 'object' || (d.on !== undefined && typeof d.on !== 'boolean') || (d.mode !== undefined && d.mode !== 'block' && d.mode !== 'warn')) throw new Error('dataGuard must be { on: true or false, mode: block or warn }.');
    out.dataGuard = { ...(d.on !== undefined ? { on: d.on as boolean } : {}), ...(d.mode !== undefined ? { mode: d.mode as 'block' | 'warn' } : {}) };
  }
  if (r.locked !== undefined) {
    const keys = strings(r.locked, 'locked');
    const bad = keys.filter((k) => !(POLICY_KEYS as readonly string[]).includes(k));
    if (bad.length) throw new Error(`locked names policy keys only; not ${bad.join(', ')}.`);
    out.locked = keys as PolicyKey[];
  }
  return out;
}

// The approvalRequired entry a call answers to: one equal to a name of the call (its tool, tier or step kind, or a program, subcommand or both a command runs).
// An MCP tool's own name (mcp__server__tool in Claude Code, server/tool in Codex and workflows), so one entry holds everywhere.
export const bareToolName = (tool: string | undefined): string | undefined => tool?.match(/^mcp__.+?__(.+)$/)?.[1] ?? tool?.match(/^[^/]+\/(.+)$/)?.[1];

export function approvalRequiredFor(required: readonly string[], names: readonly (string | undefined)[]): string | null {
  const said = new Set(names.flatMap((n) => (n ? [n.toLowerCase()] : [])));
  return required.find((entry) => said.has(entry.trim().toLowerCase().replace(/\s+/g, ' '))) ?? null;
}
