import { SCOPE_LEVELS, type ScopeLevel, type Sourced } from '../../../../contracts/api.ts';
import { POLICY_KEYS, POLICY_LEVELS, resolvePolicy, type Policy, type PolicyKey, type PolicyLayer, type PolicyLevel } from './policy.ts';

export interface Layered<T> { level: ScopeLevel; value: T | undefined; locked?: boolean }

const wideness = (l: ScopeLevel) => SCOPE_LEVELS.indexOf(l);

// The widest level that locked wins; else the most specific level that set a value; else the built-in.
export function preferenceOf<T>(layers: readonly Layered<T>[], builtIn: T): Sourced<T> {
  const set = layers.filter((l) => l.value !== undefined).sort((a, b) => wideness(a.level) - wideness(b.level));
  const locked = set.find((l) => l.locked);
  if (locked) return { value: locked.value as T, from: locked.level, lockedBy: locked.level };
  const top = set[set.length - 1];
  return top ? { value: top.value as T, from: top.level } : { value: builtIn, from: 'default' };
}

const LEVEL_OF: Record<PolicyLevel, ScopeLevel> = { settings: 'personal', organisation: 'company', scope: 'personal', project: 'project', persona: 'persona' };
export const scopeLevelOf = (l: PolicyLevel): ScopeLevel => LEVEL_OF[l];

// The resolved policy plus, per key, the levels whose value moved it (the chip's source).
export function explainPolicy(layers: readonly PolicyLayer[]): { policy: Policy; from: Record<PolicyKey, ScopeLevel[]> } {
  const policy = resolvePolicy(layers);
  const from = Object.fromEntries(POLICY_KEYS.map((k) => [k, [] as ScopeLevel[]])) as Record<PolicyKey, ScopeLevel[]>;
  const sorted = [...layers].sort((a, b) => POLICY_LEVELS.indexOf(a.level) - POLICY_LEVELS.indexOf(b.level));
  const locked = new Set<PolicyKey>();
  const seen: PolicyLayer[] = [];
  for (const layer of sorted) {
    for (const k of POLICY_KEYS) {
      if (layer.policy[k] === undefined || locked.has(k)) continue;
      const level = scopeLevelOf(layer.level);
      const before = resolvePolicy(seen)[k];
      const after = resolvePolicy([...seen, { ...layer, policy: { [k]: layer.policy[k] } }])[k];
      if (JSON.stringify(before) !== JSON.stringify(after) && !from[k].includes(level)) from[k].push(level);
    }
    for (const k of layer.policy.locked ?? []) locked.add(k);
    seen.push(layer);
  }
  return { policy, from };
}
