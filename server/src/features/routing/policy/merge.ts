import { TASK_KINDS, WORK_SIZES, type PolicyPatch, type PolicyRule, type RoutingPolicy, type TaskKind } from '../../../../../contracts/api.ts';
import { higher } from './tiers.ts';

export const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function mergeRule(p: RoutingPolicy, patch: Partial<PolicyRule> & { id: string }, tighten: boolean): void {
  const at = p.rules.findIndex((r) => r.id === patch.id);
  if (at < 0) { p.rules.push({ text: patch.id, on: true, ...copy(patch) }); return; }
  const cur = p.rules[at]!;
  if (!tighten) { p.rules[at] = { ...cur, ...copy(patch) }; return; }
  const next: PolicyRule = { ...cur };
  if (patch.on === true) next.on = true;
  if (typeof patch.minTier === 'string' && typeof cur.minTier === 'string') next.minTier = higher(p, cur.minTier, patch.minTier);
  if (patch.effort && !cur.effort) next.effort = patch.effort;
  p.rules[at] = next;
}

// Settings replaces; a project or persona patch changes preferences freely and may only tighten quality rules.
export function applyPatch(base: RoutingPolicy, patch: PolicyPatch | undefined, tighten: boolean): RoutingPolicy {
  if (!patch) return base;
  const p = copy(base);
  if (patch.tiers && !tighten) p.tiers = [...patch.tiers];
  for (const kind of TASK_KINDS) {
    const k = patch.kinds?.[kind];
    if (k?.effort) p.kinds[kind].effort = k.effort;
    if (k?.floor) p.kinds[kind].floor = tighten ? higher(p, p.kinds[kind].floor, k.floor) : k.floor;
    const row = patch.table?.[kind];
    if (row) for (const size of WORK_SIZES) if (row[size]) p.table[kind][size] = row[size]!;
    if (patch.prefer?.[kind]) p.prefer[kind] = [...patch.prefer[kind]!];
    if (patch.personaByKind?.[kind]) p.personaByKind[kind] = patch.personaByKind[kind]!;
  }
  for (const r of patch.rules ?? []) mergeRule(p, r, tighten);
  // A project's or persona's own rules are tried before the ones from Settings.
  if (patch.myRules) p.myRules = tighten ? [...copy(patch.myRules), ...(p.myRules ?? [])] : copy(patch.myRules);
  if (patch.criticalPaths) p.criticalPaths = tighten ? [...new Set([...p.criticalPaths, ...patch.criticalPaths])] : [...patch.criticalPaths];
  if (!tighten) {
    for (const k of Object.keys(patch.typicalTokens ?? {}) as TaskKind[]) p.typicalTokens[k] = { ...p.typicalTokens[k], ...patch.typicalTokens![k] };
    for (const k of Object.keys(patch.priors ?? {}) as TaskKind[]) p.priors[k] = { ...p.priors[k], ...patch.priors![k] };
    if (patch.reviewMinutes) p.reviewMinutes = { ...p.reviewMinutes, ...patch.reviewMinutes };
  }
  return p;
}
