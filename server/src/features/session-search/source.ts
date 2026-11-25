import type { KnowledgeSource } from '../knowledge/index.ts';
import type { SessionSearch } from './service.ts';

export function sessionSearchSource(search: Pick<SessionSearch, 'find'>): KnowledgeSource {
  return {
    id: 'session-search',
    async search(query, scope, limit) {
      const { hits } = await search.find(query, { projects: scope.projects, who: null }, limit);
      return hits.map((h, i) => ({ sourceId: 'session-search', ref: h.sessionId, projectId: h.projectId, title: h.title, snippet: h.snippet, score: 1 / (i + 1) }));
    },
  };
}
