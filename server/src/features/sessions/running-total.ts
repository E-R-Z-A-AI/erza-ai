import type { RunningTotal, SessionEvent } from '../../../../contracts/api.ts';

interface Reported { costUsd?: number; usage?: Record<string, number>; running?: RunningTotal }

const lower = (now: number | undefined, before: number | undefined) => now !== undefined && before !== undefined && now < before;

// A turn's own share of a running total: the total less what the turn before reported. A total that went down began
// again (a new conversation on the runtime's side), so it is this turn's own.
export function ownShare<T extends Reported>(result: T, earlier: SessionEvent[]): T {
  const now = result.running;
  if (!now) return result;
  const before = earlier.findLast((e): e is Extract<SessionEvent, { kind: 'result' }> => e.kind === 'result' && e.running !== undefined)?.running;
  const began = !before || lower(now.costUsd, before.costUsd) || Object.entries(now.usage ?? {}).some(([key, value]) => lower(value, before.usage?.[key]));
  const less = (value: number, earlierValue: number | undefined) => (began ? value : value - (earlierValue ?? 0));
  return {
    ...result,
    ...(now.costUsd !== undefined ? { costUsd: less(now.costUsd, before?.costUsd) } : {}),
    ...(now.usage ? { usage: Object.fromEntries(Object.entries(now.usage).map(([key, value]) => [key, less(value, before?.usage?.[key])])) } : {}),
  };
}
