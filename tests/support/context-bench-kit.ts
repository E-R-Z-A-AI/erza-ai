import path from 'node:path';
import { readIndex } from '../../server/src/features/knowledge/readers.ts';
import { owns } from '../../server/src/features/knowledge/map/impact.ts';
import { queryTerms } from '../../server/src/features/knowledge/search/rank.ts';
import { foldText } from '../../server/src/shared/text.ts';

const words = (s: string) => foldText(s.replace(/[/\\._-]+/g, ' '));

// Arm K: the kit's own routing, done lexically. The query's terms are matched against each scope's id, owned paths
// and context files; the best scope's files come first (those whose path holds most terms first), then the files of
// the scopes it depends on. Returns null when the repository carries no generated kit index.
export function kitRouter(repo: string, files: string[], limitChars: number): ((query: string, limit: number) => { files: string[]; scopes: string[] }) | null {
  const index = readIndex(repo, limitChars);
  if (index.error || !index.scopes.length) return null;
  const byId = new Map(index.scopes.map((s) => [s.id, s]));
  const text = new Map(index.scopes.map((s) => [s.id, words([s.id, ...s.paths, ...(s.context ? [path.posix.basename(s.context)] : [])].join(' '))]));
  const owned = new Map(index.scopes.map((s) => [s.id, files.filter((f) => s.paths.some((p) => owns(p, f)))]));
  return (query, limit) => {
    const terms = queryTerms(query, 32);
    const ranked = index.scopes.map((s) => ({ id: s.id, hits: terms.filter((t) => text.get(s.id)!.includes(t)).length })).filter((s) => s.hits > 0).sort((a, b) => b.hits - a.hits);
    if (!ranked.length) return { files: [], scopes: [] };
    const scopes = [ranked[0].id, ...(byId.get(ranked[0].id)?.dependsOn ?? [])];
    const out: string[] = [];
    for (const id of scopes) {
      const inScope = (owned.get(id) ?? []).map((f) => ({ f, n: terms.filter((t) => words(f).includes(t)).length })).sort((a, b) => b.n - a.n || a.f.localeCompare(b.f));
      for (const { f } of inScope) if (!out.includes(f)) out.push(f);
      if (out.length >= limit) break;
    }
    return { files: out.slice(0, limit), scopes };
  };
}
