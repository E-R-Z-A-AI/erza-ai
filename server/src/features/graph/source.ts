import type { KnowledgeSource } from '../knowledge/index.ts';
import type { GraphRepository } from './repository.ts';
import type { GraphNode } from './types.ts';

const wordsOf = (text: string) => [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}@._/-]+/u).map((w) => w.replace(/^[.?!,]+|[.?!,]+$/g, '')).filter((w) => w.length > 1))];
const quotedOf = (text: string) => [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1].trim().toLowerCase()).filter(Boolean);
const named = (n: GraphNode, word: string) => n.label.toLowerCase() === word || n.label.toLowerCase().split(/[/@:.]/).includes(word);

// A question is read as the names it holds, a quoted one whole; a node is a hit with the projects it links to, and the
// specs a decision governs, in its snippet, so "which projects use X" and "what does decision Y govern" are answered by the hit itself.
export function graphSource(repository: () => Promise<Pick<GraphRepository, 'find' | 'neighbours'>>, neighbourLimit: number): KnowledgeSource {
  return {
    id: 'graph',
    async search(query, scope, limit) {
      const repo = await repository();
      const nodes = new Map<string, GraphNode>();
      for (const phrase of quotedOf(query)) for (const n of await repo.find(phrase, limit, scope.projects)) if (n.label.toLowerCase() === phrase) nodes.set(n.id, n);
      for (const word of wordsOf(query)) for (const n of await repo.find(word, limit, scope.projects)) if (named(n, word)) nodes.set(n.id, n);
      return Promise.all([...nodes.values()].slice(0, limit).map(async (n, i) => {
        const linked = (await repo.neighbours(n.id, neighbourLimit, scope.projects)).filter((x) => x.node.kind === 'project' || (x.edge.kind === 'decides' && x.edge.src === n.id)).map((x) => x.node.label);
        return { sourceId: 'graph', ref: n.id, projectId: n.projectId, title: n.label, snippet: `${n.kind}${linked.length ? `: ${linked.join(', ')}` : ''}`, score: 1 / (i + 1) };
      }));
    },
  };
}
