import type { PolicyRule, RoutingFactor, RoutingPolicy, WorkRequest } from '../../../../../contracts/api.ts';
import { higher, oneUp, rankOf, ruleTier } from '../policy/tiers.ts';
import type { Plan, Read } from './types.ts';

const QUALITY_SIGNALS = new Set(['checker-unmet', 'gate-blocked', 'review-rejected', 'reopened', 'person-retry', 'unsure', 'failed']);

function matches(rule: PolicyRule, req: WorkRequest, read: Read): boolean {
  const w = rule.when;
  if (!w) return true;
  if (w.kinds && !w.kinds.includes(read.kind)) return false;
  if (w.critical !== undefined && w.critical !== read.critical) return false;
  if (w.risk && !(w.risk === true ? read.risk.length > 0 : read.risk.some((r) => (w.risk as string[]).includes(r.flag)))) return false;
  if (w.doneGate !== undefined && w.doneGate !== (req.doneGate === true)) return false;
  if (w.attended !== undefined && w.attended !== req.attended) return false;
  if (w.domain && !(read.domain && w.domain.includes(read.domain))) return false;
  if (w.source && !w.source.includes(req.source)) return false;
  return true;
}

const on = (p: RoutingPolicy, id: string) => p.rules.find((r) => r.id === id)?.on === true;

// A quality failure of the last try (not a start failure, a limit or a budget stop) makes the next try start higher.
function retryFloor(p: RoutingPolicy, req: WorkRequest): string | null {
  const last = req.attempts?.at(-1);
  if (!last || !last.signal || !QUALITY_SIGNALS.has(last.signal) || !last.executor.tier || rankOf(p, last.executor.tier) < 0) return null;
  return oneUp(p, last.executor.tier);
}

// Step 4: the target from the table, the floor raised by every matching hard rule, the target never below the floor.
export function planTier(req: WorkRequest, read: Read, policy: RoutingPolicy): Plan {
  const base = policy.kinds[read.kind].floor;
  let floor = base;
  let effort: string | null = null;
  const factors: RoutingFactor[] = [];
  const raise = (code: string, text: string, tier: string | null) => {
    if (!tier || rankOf(policy, tier) <= rankOf(policy, floor)) return;
    floor = higher(policy, floor, tier);
    factors.push({ code, text });
  };
  for (const rule of policy.rules) {
    if (!rule.on || !rule.minTier && !rule.effort || !rule.when || !matches(rule, req, read)) continue;
    if (rule.effort) effort = rule.effort;
    raise(rule.id, rule.text, ruleTier(rule, read.kind));
  }
  if (on(policy, 'review-not-weaker') && read.kind === 'review') raise('review-not-weaker', policy.rules.find((r) => r.id === 'review-not-weaker')!.text, req.makerTier ?? null);
  const retry = on(policy, 'retry-up') ? retryFloor(policy, req) : null;
  raise('retry-up', policy.rules.find((r) => r.id === 'retry-up')?.text ?? '', retry);
  const table = policy.table[read.kind][read.size];
  const target = higher(policy, table, floor);
  return { policy, floor, target, floorFactors: factors, ruleRaised: rankOf(policy, floor) > rankOf(policy, base), effort };
}
