import type { RoutingFactor, RoutingPolicy, RoutingSkip, TaskKind } from '../../../../../contracts/api.ts';
import { rankOf } from '../policy/tiers.ts';
import type { Candidate, RouterDeps } from './types.ts';

export interface Pool { eligible: Candidate[]; skippedBy: Map<string, string> }
export interface Picked { chosen: Candidate | null; factors: RoutingFactor[] }

const SOFT_SKIPS = new Set(['state', 'budget']);

function orderIndex(order: string[], c: Candidate): number {
  const at = [c.executor.profileId, c.executor.runtime, c.local ? 'local' : ''].map((t) => (t ? order.indexOf(t) : -1)).filter((i) => i >= 0);
  return at.length ? Math.min(...at) : order.length;
}

const priceSum = (c: Candidate): number => (c.entry?.price?.inPerM ?? Infinity) + (c.entry?.price?.outPerM ?? Infinity);

// First difference wins: the project's preferred list, who pays (a plan before a paid API), the person's order,
// expected total cost, catalog price, id.
export function ordered(list: Candidate[], kind: TaskKind, policy: RoutingPolicy, deps: RouterDeps, cost: (c: Candidate) => number | null): Candidate[] {
  const prefer = policy.prefer[kind] ?? [];
  const pref = (c: Candidate) => { const i = prefer.indexOf(c.executor.profileId); return i < 0 ? prefer.length : i; };
  const payers: string[] = deps.config.routingPayerOrder;
  const pays = (c: Candidate) => { const i = payers.indexOf(c.executor.payer ?? ''); return i < 0 ? payers.length : i; };
  return [...list].sort((a, b) => pref(a) - pref(b)
    || pays(a) - pays(b)
    || orderIndex(deps.config.autoOrder, a) - orderIndex(deps.config.autoOrder, b)
    || (cost(a) ?? Infinity) - (cost(b) ?? Infinity)
    || priceSum(a) - priceSum(b)
    || a.executor.profileId.localeCompare(b.executor.profileId));
}

// Step 7: at the target; else up while not above the ask tier; else down, only when a candidate was held back by state or budget.
export function pickFrom(pool: Pool, target: string, floor: string, kind: TaskKind, policy: RoutingPolicy, askAbove: string, deps: RouterDeps, cost: (c: Candidate) => number | null): Picked {
  const at = (tier: string) => ordered(pool.eligible.filter((c) => c.executor.tier === tier), kind, policy, deps, cost);
  const first = at(target)[0];
  if (first) return { chosen: first, factors: [] };
  const t = rankOf(policy, target);
  for (let r = t + 1; r <= Math.min(rankOf(policy, askAbove), policy.tiers.length - 1); r++) {
    const up = at(policy.tiers[r]!)[0];
    if (up) return { chosen: up, factors: [{ code: 'tier-up', text: `Nothing at ${target} could take it, so it moves up to ${policy.tiers[r]}.` }] };
  }
  const held = [...pool.skippedBy.values()].some((code) => SOFT_SKIPS.has(code));
  if (!held) return { chosen: null, factors: [] };
  for (let r = t - 1; r >= rankOf(policy, floor); r--) {
    const down = at(policy.tiers[r]!)[0];
    if (down) return { chosen: down, factors: [{ code: 'tier-down', text: `Nothing at ${target} is ready or within budget, so it takes ${policy.tiers[r]}, which is still above the floor.` }] };
  }
  return { chosen: null, factors: [] };
}

// A pick that is not the first payer of its tier names the earlier one that was held back, and why.
export function payerFactor(best: Candidate | null, pool: Candidate[], skipped: RoutingSkip[], payers: string[]): RoutingFactor | null {
  if (!best) return null;
  const rank = (c: Candidate) => { const i = payers.indexOf(c.executor.payer ?? ''); return i < 0 ? payers.length : i; };
  const held = pool.find((c) => c !== best && c.executor.tier === best.executor.tier && rank(c) < rank(best) && skipped.some((s) => s.profileId === c.executor.profileId));
  if (!held) return null;
  const why = skipped.find((s) => s.profileId === held.executor.profileId)!.reason;
  return { code: 'payer', text: `${held.label} comes first by who pays, but ${why.charAt(0).toLowerCase()}${why.slice(1).replace(/\.$/, '')}; so ${best.label} takes it.` };
}
