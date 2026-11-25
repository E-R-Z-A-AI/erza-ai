import type { AccessTable } from '../access/index.ts';

export const graphAccess: AccessTable = {
  'GET /api/graph/map': { action: 'graph.read' },
  'GET /api/graph/map/find': { action: 'graph.read' },
  'GET /api/graph/map/project/:id': { action: 'graph.read' },
  'POST /api/projects/:id/tools/graph-find': { action: 'tools.call' },
  'POST /api/projects/:id/tools/graph-neighbours': { action: 'tools.call' },
  'POST /api/projects/:id/tools/graph-overview': { action: 'tools.call' },
  'POST /api/projects/:id/tools/graph-path': { action: 'tools.call' },
};
