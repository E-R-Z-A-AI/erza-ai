import type { CatalogEntry, Executor, RoutingEstimate, TaskKind, WorkRequest, WorkSize } from '../../../../../contracts/api.ts';
import { entryFor } from '../executors/candidates.ts';
import type { RoutingPolicy } from '../../../../../contracts/api.ts';
import type { RouterDeps } from './types.ts';

interface Price { inPerM: number; outPerM: number }

const perM = 1_000_000;
const priceOf = (e: CatalogEntry | null): Price | null => (e?.price?.inPerM != null && e.price.outPerM != null ? { inPerM: e.price.inPerM, outPerM: e.price.outPerM } : null);
const blended = (p: Price) => p.inPerM + p.outPerM;

const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

// A profile that runs the runtime's default model is priced at the model it last ran on, when the log knows one.
export function modelOf(deps: RouterDeps, e: Pick<Executor, 'profileId' | 'model'>): string | null {
  return e.model ?? deps.history().findLast((r) => r.profileId === e.profileId && r.model)?.model ?? null;
}

export function spendFor(deps: RouterDeps, policy: RoutingPolicy, e: Pick<Executor, 'profileId' | 'model'>, kind: TaskKind, size: WorkSize, req: WorkRequest, reference: Pick<Executor, 'profileId' | 'model'> | null): { usd: number | null; basis: RoutingEstimate['basis'] } {
  const model = modelOf(deps, e);
  const rows = deps.history().filter((r) => r.model === model && r.costUsd != null && r.projectId === req.projectId && r.routing?.kind === kind && r.routing.size === size);
  if (model && rows.length >= deps.config.routingEstimateMin) return { usd: median(rows.map((r) => r.costUsd!)), basis: 'history' };
  const price = priceOf(entryFor(deps.catalog(), model));
  if (req.estimate?.usd != null) {
    const ref = reference ? priceOf(entryFor(deps.catalog(), modelOf(deps, reference))) : null;
    return { usd: price && ref ? req.estimate.usd * (blended(price) / blended(ref)) : req.estimate.usd, basis: 'card-estimate' };
  }
  const tokens = policy.typicalTokens[kind]?.[size];
  if (price && tokens) return { usd: (tokens.in * price.inPerM + tokens.out * price.outPerM) / perM, basis: 'policy-table' };
  return { usd: null, basis: 'unknown' };
}

export function estimateFor(deps: RouterDeps, policy: RoutingPolicy, chosen: Executor | null, legacy: Executor | null, kind: TaskKind, size: WorkSize, req: WorkRequest): RoutingEstimate {
  const c = deps.config;
  const mine = chosen ? spendFor(deps, policy, chosen, kind, size, req, legacy) : { usd: null, basis: 'unknown' as const };
  const old = legacy ? spendFor(deps, policy, legacy, kind, size, req, legacy).usd : null;
  return { usd: mine.usd, lowUsd: mine.usd === null ? null : mine.usd * c.routingRangeLow, highUsd: mine.usd === null ? null : mine.usd * c.routingRangeHigh, legacyUsd: old, basis: mine.basis };
}
