import type { RoutingFactor } from '../../../../../contracts/api.ts';
import type { Read } from './types.ts';

const NOT_RULES = new Set(['kind', 'size', 'table', 'order']);

// One short line: what the work reads as, the tier it needs, any rule that moved it, and a pin note. The signals
// behind the reading (which word, which size, who pays, who was skipped) are in the factors, for Why.
export function explain(read: Read, tier: string | null, factors: RoutingFactor[], pinnedNote: string | null, found = true): string {
  const head = `This reads as ${read.kind} work of size ${read.size}${read.critical ? ', critical' : ''}`;
  const rules = factors.filter((f) => !NOT_RULES.has(f.code)).map((f) => f.text);
  return [tier ? `${head}, so it needs ${tier}.` : `${head}.`, found ? null : 'No model fits it.', ...rules, pinnedNote].filter(Boolean).join(' ');
}
