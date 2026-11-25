import { SourceUnavailable, byScore, type KnowledgeSource } from '../knowledge/index.ts';
import type { DocProject, DocumentIndex } from './service.ts';

// Searching by meaning needs the embedding model; without it the words alone answered, which is not the store being measured.
export function documentsSource(index: Pick<DocumentIndex, 'search' | 'document'>, projects: (ids: string[] | null) => DocProject[]): KnowledgeSource {
  return {
    id: 'documents',
    async search(query, scope, limit) {
      const found = await index.search(projects(scope.projects), query, limit);
      if (!found.how.meaning) throw new SourceUnavailable(found.problems[0] ?? 'The embedding model did not answer.');
      return byScore(found.hits.map((h) => ({ sourceId: 'documents', ref: h.path, projectId: h.projectId, title: h.title, snippet: h.text, score: h.score })), limit);
    },
    async read(ref, scope) {
      const found = await Promise.all(projects(scope.projects).map(async (p) => ({ p, text: await index.document(p, ref) })));
      return found.flatMap(({ p, text }) => (text === null ? [] : [{ sourceId: 'documents', ref, projectId: p.id, title: ref, text }]));
    },
  };
}
