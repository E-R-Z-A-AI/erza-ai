import type { SessionEvent } from '../../../../contracts/api.ts';

export type LiveCost = { usd: number | null };

export function liveCostOf(events: SessionEvent[], active: boolean): LiveCost | null {
  if (!active) return null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === 'result') return null;
    if (e.kind === 'cost') return { usd: e.estimateUsd };
  }
  return null;
}

export const liveCostMoney = (usd: number): string => `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
export const liveCostText = (c: LiveCost): string => (c.usd === null ? 'no live estimate' : `≈ ${liveCostMoney(c.usd)} so far (estimate)`);
