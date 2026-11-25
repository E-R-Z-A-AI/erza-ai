import type { SessionActivity } from '../artifacts/index.ts';
import type { KnowledgeRetrieval } from './retrieval/service.ts';
import type { KnowledgeSearch, SearchProject } from './search/service.ts';

export interface SourceHit { sourceId: string; ref: string; projectId: string | null; title: string; snippet: string; score: number }
export interface SourceScope { projects: string[] | null }
export interface SourceDocument { sourceId: string; ref: string; projectId: string; title: string; text: string }
export interface KnowledgeSource {
  id: 'knowledge-index' | 'documents' | 'graph' | 'session-search' | (string & {});
  search(query: string, scope: SourceScope, limit: number): Promise<SourceHit[]>;
  // One whole indexed document by the ref a hit carries, from the projects in scope; absent where a source cannot give one.
  read?(ref: string, scope: SourceScope): Promise<SourceDocument[]>;
}

// A model the source needs did not answer: what it found cannot be judged, so a check reports it as inconclusive.
export class SourceUnavailable extends Error {}

export const byScore = (hits: SourceHit[], limit: number): SourceHit[] => [...hits].sort((a, b) => b.score - a.score).slice(0, limit);

export interface KnowledgeIndexSourceDeps {
  retrieval: Pick<KnowledgeRetrieval, 'ask'>;
  search: Pick<KnowledgeSearch, 'document'>;
  projects: (ids: string[] | null) => SearchProject[];
  activity: (projectId: string) => SessionActivity[];
}

export function knowledgeIndexSource({ retrieval, search, projects, activity }: KnowledgeIndexSourceDeps): KnowledgeSource {
  return {
    id: 'knowledge-index',
    async search(query, scope, limit) {
      const found = await Promise.all(projects(scope.projects).map(async (p) => (await retrieval.ask(p, query, limit, activity(p.id))).hits.map((h): SourceHit => ({ sourceId: 'knowledge-index', ref: h.path, projectId: p.id, title: h.path, snippet: h.snippet, score: h.score }))));
      return byScore(found.flat(), limit);
    },
    async read(ref, scope) {
      const found = await Promise.all(projects(scope.projects).map(async (p) => ({ p, text: await search.document(p, ref) })));
      return found.flatMap(({ p, text }) => (text === null ? [] : [{ sourceId: 'knowledge-index', ref, projectId: p.id, title: ref, text }]));
    },
  };
}
