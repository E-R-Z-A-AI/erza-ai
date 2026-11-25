import type { PointerItem, ProjectCardSummary } from '../../../../contracts/api.ts';
import type { Domain } from './taxonomy.ts';
import { splitWords } from './kinds.ts';

export interface PointerInputs {
  skills: { name: string; description: string }[];
  card: Pick<ProjectCardSummary, 'entryFiles'> | null;
}

// Pure: what to start from for this request, each with the reason; the person decides whether to use any of it.
export function pointerOf(text: string, domain: Domain | null, inputs: PointerInputs, limits: { maxItems: number; minWordLength: number }): PointerItem[] {
  const said = new Set(splitWords(text).filter((t) => [...t].length >= limits.minWordLength));
  const skills = inputs.skills
    .map((s) => ({ s, hits: [...new Set(splitWords(`${s.name} ${s.description}`).filter((t) => said.has(t)))] }))
    .filter((x) => x.hits.length)
    .sort((a, b) => b.hits.length - a.hits.length)
    .slice(0, limits.maxItems)
    .map(({ s, hits }): PointerItem => ({ type: 'skill', name: s.name, reason: `it matches "${hits[0]}"` }));
  const sources = domain?.sources ?? {};
  const knowledge = Object.entries(sources)
    .filter(([source]) => source !== 'entry-files' && (source !== 'card' || inputs.card))
    .map(([source, why]): PointerItem => ({ type: 'knowledge', name: source, reason: why }));
  const files = sources['entry-files'] && inputs.card
    ? inputs.card.entryFiles.slice(0, limits.maxItems).map((f): PointerItem => ({ type: 'file', name: f, reason: sources['entry-files'] }))
    : [];
  return [...skills, ...knowledge, ...files];
}
