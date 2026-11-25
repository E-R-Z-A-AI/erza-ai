import type { SessionRecord, TaskSpend } from '../../../../contracts/api.ts';

export function taskChain(get: (id: string) => SessionRecord | undefined, from: SessionRecord): SessionRecord[] {
  const seen = new Set([from.id]);
  const walk = (next: (r: SessionRecord) => string | undefined): SessionRecord[] => {
    const out: SessionRecord[] = [];
    for (let r = get(next(from) ?? ''); r && !seen.has(r.id); r = get(next(r) ?? '')) { seen.add(r.id); out.push(r); }
    return out;
  };
  return [...walk((r) => r.handoffFrom).reverse(), from, ...walk((r) => r.handoffTo)];
}

export function taskSpend(chain: SessionRecord[]): TaskSpend {
  const costs = chain.flatMap((r) => r.events.flatMap((e) => (e.kind === 'result' && typeof e.costUsd === 'number' ? [e.costUsd] : [])));
  return { costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null, sessions: chain.length };
}

// What these sessions spent since the first of this month, local time; turns with no reported cost add nothing.
export function monthSpend(records: SessionRecord[], now = new Date()): number {
  const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  return records.filter((r) => r.createdAt >= from).reduce((sum, r) => sum + (taskSpend([r]).costUsd ?? 0), 0);
}

// What these sessions spent since local midnight.
export function daySpend(records: SessionRecord[], now = new Date()): number {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  return records.filter((r) => r.createdAt >= from).reduce((sum, r) => sum + (taskSpend([r]).costUsd ?? 0), 0);
}

export const dayStopText = (cap: number, spent: number): string =>
  `This project spent $${spent.toFixed(2)} of its $${cap} daily budget (ACC_PROJECT_BUDGET_USD_PER_DAY). Raise it in Settings, or wait for tomorrow.`;

export const monthStopText = (cap: number, spent: number): string =>
  `This project spent $${spent.toFixed(2)} of its $${cap} monthly budget (ACC_PROJECT_BUDGET_USD_PER_MONTH). Raise it in Settings, or wait for next month.`;

export const personaStopText = (cap: number, spent: number): string =>
  `This persona spent $${spent.toFixed(2)} of its $${cap} monthly budget. Raise it on the Agents page, or wait for next month.`;

export const budgetStopText = (cap: number, sessions: number): string =>
  `This task reached its $${cap} budget across ${sessions} session${sessions === 1 ? '' : 's'}.`;

export const reachedBudget = (spend: TaskSpend, cap: number | null | undefined): boolean => cap != null && spend.costUsd !== null && spend.costUsd >= cap;
