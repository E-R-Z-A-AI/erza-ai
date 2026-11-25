import { foldText } from '../../../shared/text.ts';
import { containsTerm } from './snippet.ts';
import type { PassageRow } from './store.ts';

const QUOTED = /"([^"\n]{2,})"|`([^`\n]{2,})`|(?<!\w)'([^'\n]{2,}?)'(?!\w)/g;
// A path ("src/a.ts", "docs\\plan"), a file name ("plan.md"), or an identifier (queryTerms, KnowledgeMap, ORDERS_PORT).
const NAMED = /[\w.-]*\w[/\\][\w./\\-]+|\b[\w-]{2,}\.[A-Za-z]{1,5}\b|\b[a-z]+[A-Z]\w*|\b[A-Z][a-z0-9]+[A-Z]\w*|\b\w+_\w+\b/g;

// The parts of a question that name one thing exactly rather than describe it.
export function exactTokens(query: string): string[] {
  const quoted = [...query.matchAll(QUOTED)].map((m) => m[1] ?? m[2] ?? m[3]);
  const rest = query.replace(QUOTED, ' ');
  return [...new Set([...quoted, ...(rest.match(NAMED) ?? [])].map((t) => foldText(t).replace(/\\/g, '/').trim()).filter(Boolean))];
}

// Fast path: the question names something exactly and the best file holds every such name and enough of the other
// words, so the meaning search and the graph widening would only add noise and time. coverage above 1 never fires.
export function isFast(query: string, terms: string[], top: PassageRow | undefined, coverage: number): boolean {
  if (!top || coverage > 1 || !terms.length) return false;
  const exact = exactTokens(query);
  if (!exact.length) return false;
  const path = top.path.toLowerCase();
  if (!exact.every((t) => top.folded.includes(t) || path.includes(t))) return false;
  const covered = terms.filter((t) => containsTerm(top.folded, t, top.text) || containsTerm(top.name, t)).length;
  return covered / terms.length >= coverage;
}
