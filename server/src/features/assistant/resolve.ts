import { queryTerms } from '../knowledge/index.ts';

export interface ResolveProject {
  id: string; name: string; aliases: string[];
  // Text of the project's card (what it is, technologies, terms, entry files); matched word by word.
  cardText: string;
  // ISO time of the latest work in it, '' when none is known.
  lastActive: string;
}
export interface ResolveInput {
  text: string; projects: ResolveProject[]; currentProjectId: string | null;
  // Where a search across every project landed: one entry per hit.
  hitProjectIds: string[];
  limits: { clearRatio: number; minScore: number; cardWeight: number; hitWeight: number };
}
export type Resolution =
  | { kind: 'named' | 'current' | 'clear'; project: ResolveProject }
  | { kind: 'ask'; candidates: [ResolveProject, ResolveProject] }
  | { kind: 'none' };

const TRIAL = /\s*\(trial\)\s*$/i;
const MANY = 10_000;
const words = (text: string) => queryTerms(text, MANY);
export const baseName = (name: string) => name.replace(TRIAL, '').trim();
const isTrial = (p: ResolveProject) => TRIAL.test(p.name);

// Newest work first; between a project and its "(trial)" copy, the real one.
const newer = (a: ResolveProject, b: ResolveProject) => Number(isTrial(a)) - Number(isTrial(b)) || b.lastActive.localeCompare(a.lastActive) || a.name.localeCompare(b.name);

// Which project a request is about, without a model: a name or alias in the request, else the project it was asked
// from, else the request's words against the cards and where the search hits landed.
export function resolveProject({ text, projects, currentProjectId, hitProjectIds, limits }: ResolveInput): Resolution {
  const asked = new Set(words(text));
  const named = projects.flatMap((p) => [p.name, ...p.aliases].map((n) => ({ p, terms: words(baseName(n)) }))
    .filter((m) => m.terms.length > 0 && m.terms.every((t) => asked.has(t))));
  if (named.length) {
    const longest = Math.max(...named.map((m) => m.terms.length));
    const best = [...new Set(named.filter((m) => m.terms.length === longest).map((m) => m.p))].sort(newer);
    return { kind: 'named', project: best[0] };
  }
  const current = projects.find((p) => p.id === currentProjectId);
  if (current) return { kind: 'current', project: current };

  const owners = new Map<string, Set<string>>();
  const known = projects.map((p) => ({ p, own: new Set(words([p.name, ...p.aliases, p.cardText].join(' '))) }));
  for (const { p, own } of known) for (const t of own) if (asked.has(t)) (owners.get(t) ?? owners.set(t, new Set()).get(t)!).add(p.id);
  const hits = new Map<string, number>();
  for (const id of hitProjectIds) hits.set(id, (hits.get(id) ?? 0) + 1);
  const scored = known.map(({ p, own }) => {
    let card = 0;
    let unique = 0;
    for (const t of own) if (asked.has(t)) { card += 1 / owners.get(t)!.size; if (owners.get(t)!.size === 1) unique += 1; }
    return { p, card, unique, score: card * limits.cardWeight + (hits.get(p.id) ?? 0) * limits.hitWeight };
  }).filter((s) => s.score >= limits.minScore).sort((a, b) => b.score - a.score || newer(a.p, b.p));
  // A "(trial)" copy never competes with the project it copies.
  const ranked = scored.filter((s) => !isTrial(s.p) || !scored.some((o) => !isTrial(o.p) && baseName(o.p.name) === baseName(s.p.name)));
  const [first, second] = ranked;
  if (!first) return { kind: 'none' };
  if (!second || first.score >= second.score * limits.clearRatio) return { kind: 'clear', project: first.p };
  // Asked only when the request's own words point at both; a tie in where file hits landed is answered across projects.
  if (first.card === 0 && second.card === 0) return { kind: 'none' };
  // Words both projects share ("which ones use ASP.NET Core") ask about what they have in common: answered across projects.
  if (first.unique === 0 || second.unique === 0) return { kind: 'none' };
  return { kind: 'ask', candidates: [first.p, second.p].sort(newer) as [ResolveProject, ResolveProject] };
}
