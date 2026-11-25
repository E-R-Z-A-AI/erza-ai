import type { DashboardActivity, DashboardUsageSeries } from '../../../../contracts/api.ts';
import { bucketOf, type Buckets } from './buckets.ts';
import type { SessionDigest } from './digest.ts';

const OTHER = '';

// Tokens and cost per runtime and model; past maxSeries the smallest share one "other" series (provider '').
export function usageSection(digests: SessionDigest[], b: Buckets, maxSeries: number): Omit<DashboardActivity['usage'], 'from'> {
  const n = b.starts.length;
  const byKey = new Map<string, DashboardUsageSeries & { weight: number }>();
  const seen = new Map<string, { cost: boolean; tokens: boolean }>();
  for (const d of digests) {
    for (const t of d.turns) {
      const i = t.result ? bucketOf(b, t.end) : -1;
      if (i < 0) continue;
      const key = `${d.provider}\u0000${d.model ?? ''}`;
      let s = byKey.get(key);
      if (!s) byKey.set(key, s = { provider: d.provider, model: d.model, cost: Array(n).fill(null), fresh: Array(n).fill(0), cached: Array(n).fill(0), output: Array(n).fill(0), costReported: false, tokensReported: false, weight: 0 });
      const p = seen.get(d.provider) ?? { cost: false, tokens: false };
      if (t.costUsd !== null) { s.cost[i] = (s.cost[i] ?? 0) + t.costUsd; s.costReported = p.cost = true; }
      if (t.fresh !== null) {
        s.fresh[i] += t.fresh; s.cached[i] += t.cached ?? 0; s.output[i] += t.output ?? 0;
        s.tokensReported = p.tokens = true;
        s.weight += t.fresh + (t.output ?? 0);
      }
      seen.set(d.provider, p);
    }
  }
  const ranked = [...byKey.values()].sort((a, z) => z.weight - a.weight);
  const kept = ranked.length > maxSeries ? ranked.slice(0, maxSeries - 1) : ranked;
  const rest = ranked.slice(kept.length);
  if (rest.length) {
    const other: DashboardUsageSeries & { weight: number } = { provider: OTHER, model: null, cost: Array(n).fill(null), fresh: Array(n).fill(0), cached: Array(n).fill(0), output: Array(n).fill(0), costReported: false, tokensReported: false, weight: 0 };
    for (const s of rest) {
      for (let i = 0; i < n; i++) {
        if (s.cost[i] !== null) other.cost[i] = (other.cost[i] ?? 0) + s.cost[i]!;
        other.fresh[i] += s.fresh[i]; other.cached[i] += s.cached[i]; other.output[i] += s.output[i];
      }
      other.costReported ||= s.costReported;
      other.tokensReported ||= s.tokensReported;
    }
    kept.push(other);
  }
  const missing = (what: 'cost' | 'tokens') => [...seen].filter(([, p]) => !p[what]).map(([provider]) => provider).sort();
  return { series: kept.map(({ weight: _, ...s }) => s), costMissing: missing('cost'), tokensMissing: missing('tokens') };
}
