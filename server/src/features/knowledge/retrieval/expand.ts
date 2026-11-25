import type { KnowledgeHit } from '../../../../../contracts/api.ts';
import { type Graph, type Step, structure } from '../map/graph.ts';
import type { Expander } from '../search/service.ts';

export interface ExpandOptions { seeds: number; depth: number; decay: number; maxDegree: number }

// Rank-based scores, so the word and meaning scores need no common scale: the i-th file found holds 1/i, and each of
// the top seeds hands decay^depth of its own to the files its imports and links reach, both ways. A file found and
// also reached rises; one only reached joins where its score puts it. A side of a file with more than maxDegree
// edges is not followed: a module everything imports says nothing about this question.
export function expander(graph: Graph, options: ExpandOptions): Expander {
  const { out, in: back } = structure(graph);
  const sides = (file: string): Step[] => [out.get(file) ?? [], back.get(file) ?? []].flatMap((list) => (list.length > options.maxDegree ? [] : list));
  return (files, limit) => {
    const score = new Map(files.map((f, i) => [f, 1 / (i + 1)]));
    const via = new Map<string, { from: string; kind: Step['kind']; gift: number }>();
    files.slice(0, options.seeds).forEach((seed, i) => {
      const seen = new Set([seed]);
      let frontier = [seed];
      for (let d = 1; d <= options.depth && frontier.length; d++) {
        const gift = options.decay ** d / (i + 1);
        const next: string[] = [];
        for (const file of frontier) {
          for (const step of sides(file)) {
            if (seen.has(step.path)) continue;
            seen.add(step.path);
            next.push(step.path);
            score.set(step.path, (score.get(step.path) ?? 0) + gift);
            if (!files.includes(step.path) && (via.get(step.path)?.gift ?? 0) < gift) via.set(step.path, { from: seed, kind: step.kind, gift });
          }
        }
        frontier = next;
      }
    });
    const order = [...score.keys()].sort((a, b) => score.get(b)! - score.get(a)!).slice(0, limit);
    return order.map((path) => {
      const v = via.get(path);
      const shown: KnowledgeHit['via'] | null = v ? { from: v.from, kind: v.kind } : null;
      return { path, score: score.get(path)!, via: shown };
    });
  };
}
