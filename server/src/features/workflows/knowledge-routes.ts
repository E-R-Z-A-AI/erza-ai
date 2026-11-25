import { Hono } from 'hono';
import type { KnowledgeSourcesResponse } from '../../../../contracts/workflow-agent.ts';
import { documentId, VECTOR_UNAVAILABLE } from './engine/knowledge-scope.ts';

export interface KnowledgeSourceDeps {
  projects: (projectId: string | null) => { id: string; name: string }[];
  documents: (projectId: string) => string[];
  listLimit: number;
}

// What a Knowledge slot can be pointed at: ERZA's projects, the documents indexed in them, and local vector stores (none yet).
export function knowledgeSourceRoutes({ projects, documents, listLimit }: KnowledgeSourceDeps): Hono {
  const app = new Hono();
  app.get('/api/workflow-knowledge-sources', (c) => {
    const found = projects(c.req.query('projectId') || null);
    return c.json({
      projects: found.map((p) => ({ id: p.id, name: p.name })),
      documents: found.flatMap((p) => documents(p.id).map((path) => ({ id: documentId(p.id, path), projectId: p.id, path }))).slice(0, listLimit),
      stores: [], storesNote: VECTOR_UNAVAILABLE,
    } satisfies KnowledgeSourcesResponse);
  });
  return app;
}
