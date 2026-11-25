import type { PolicyRule, RoutingPolicy, TaskKind } from '../../../../../contracts/api.ts';

type Ordered = Pick<RoutingPolicy, 'tiers'>;

export const rankOf = (p: Ordered, tier: string | null | undefined): number => (tier ? p.tiers.indexOf(tier) : -1);

export const higher = (p: Ordered, a: string, b: string): string => (rankOf(p, b) > rankOf(p, a) ? b : a);

export const oneUp = (p: Ordered, tier: string): string => p.tiers[Math.min(p.tiers.length - 1, Math.max(0, rankOf(p, tier)) + 1)]!;

export function ruleTier(rule: PolicyRule, kind: TaskKind): string | null {
  const m = rule.minTier;
  if (!m) return null;
  return typeof m === 'string' ? m : m[kind] ?? m['*'] ?? null;
}
