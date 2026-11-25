import type { AccessTable } from '../access/index.ts';

export const knowledgeAccess: AccessTable = {
  'GET /api/knowledge/evaluation': { action: 'knowledge.read' },
  'POST /api/knowledge/evaluation': { action: 'knowledge.change' },
  'GET /api/knowledge/everything': { action: 'knowledge.read' },
  'GET /api/knowledge/queue': { action: 'knowledge.read' },
  'POST /api/knowledge/queue': { action: 'knowledge.change' },
  'GET /api/projects/:id/card': { action: 'knowledge.read' },
  'GET /api/projects/:id/file': { action: 'knowledge.read' },
  'GET /api/projects/:id/harness': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/index': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/map': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/map/file': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/map/find': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/map/graph': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/map/part': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/map/progress': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/map/path': { action: 'knowledge.read' },
  'POST /api/projects/:id/knowledge/reindex': { action: 'knowledge.change' },
  'GET /api/projects/:id/knowledge/search': { action: 'knowledge.read' },
  'GET /api/projects/:id/knowledge/strategy': { action: 'knowledge.read' },
};
