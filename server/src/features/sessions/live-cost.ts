import type { CatalogPrice } from '../../../../contracts/api.ts';

interface Call { model: string | undefined; usage: Record<string, number> }

// shortcut: cache writes are priced as plain input, cache reads at a share of it; exact rates are not in the price table.
export class TurnEstimate {
  private readonly calls = new Map<string, Call>();
  private readonly price: (model: string | undefined) => CatalogPrice | null;
  private readonly cacheReadShare: number;
  private readonly fallback: () => CatalogPrice | null;

  constructor(price: (model: string | undefined) => CatalogPrice | null, cacheReadShare: number, fallback: () => CatalogPrice | null = () => null) {
    this.price = price;
    this.cacheReadShare = cacheReadShare;
    this.fallback = fallback;
  }

  report(key: string, model: string | undefined, usage: Record<string, number>): void { this.calls.set(key, { model, usage }); }

  // An unpriced call with tokens is counted at the fallback rate, so a cap never goes unchecked; null only when nothing can be priced.
  usd(): number | null {
    let total = 0;
    let priced = false;
    for (const { model, usage } of this.calls.values()) {
      if (!((usage.input_tokens ?? 0) + (usage.output_tokens ?? 0) > 0)) continue;
      let p = this.price(model);
      if (!p || p.inPerM === null || p.outPerM === null) p = this.fallback();
      if (!p || p.inPerM === null || p.outPerM === null) return null;
      const cached = usage.cached_input_tokens ?? 0;
      const fresh = Math.max(0, (usage.input_tokens ?? 0) - cached);
      total += ((fresh + cached * this.cacheReadShare) * p.inPerM + (usage.output_tokens ?? 0) * p.outPerM) / 1_000_000;
      priced = true;
    }
    if (!priced) return null;
    return Number.isFinite(total) ? total : Infinity;
  }
}
