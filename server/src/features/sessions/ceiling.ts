import type { RunCeiling } from '../../../../contracts/api.ts';

export const hasCeiling = (c: RunCeiling): boolean => c.minutes !== null || c.turns !== null || c.budgetUsd !== null;

// How the session's end reads to the person: a limit reached, not a failure.
export function limitText(kind: 'minutes' | 'turns' | 'budget', c: RunCeiling): string {
  if (kind === 'budget') return `Stopped: reached its spending limit of $${c.budgetUsd}.`;
  const n = kind === 'minutes' ? c.minutes : c.turns;
  return `Stopped: reached its limit of ${n} ${kind === 'minutes' ? 'minute' : 'step'}${n === 1 ? '' : 's'}.`;
}
