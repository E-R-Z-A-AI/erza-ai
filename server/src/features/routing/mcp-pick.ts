import type { McpSuggestion } from '../../../../contracts/api.ts';
import type { Domain } from './taxonomy.ts';
import { splitWords } from './kinds.ts';

export interface McpCandidate { id: string; name: string; text: string; builtin: boolean }

// Pure: which of the project's enabled servers the request names; ERZA's own server always stays. Nothing named, or all named: no suggestion.
export function suggestMcp(text: string, domain: Domain | null, candidates: McpCandidate[], minWordLength: number): McpSuggestion | undefined {
  const said = new Set(splitWords([text, domain?.id ?? '', ...Object.keys(domain?.sources ?? {})].join(' ')).filter((t) => [...t].length >= minWordLength));
  const named = candidates
    .filter((c) => !c.builtin)
    .map((c) => ({ c, hit: splitWords(`${c.name} ${c.text}`).find((t) => said.has(t)) }))
    .filter((x) => x.hit);
  const suggested = candidates.filter((c) => c.builtin || named.some((n) => n.c === c));
  if (!named.length || suggested.length === candidates.length) return undefined;
  return { suggested: suggested.map((c) => c.id), reason: named.map((n) => `${n.c.name} matches "${n.hit}"`).join(', ') };
}
