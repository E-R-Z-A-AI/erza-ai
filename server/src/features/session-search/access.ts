import type { AccessTable } from '../access/index.ts';

export const sessionSearchAccess: AccessTable = {
  'POST /api/projects/:id/tools/session-search': { action: 'tools.call' },
  'GET /api/session-search': { action: 'session-search.read' },
  'GET /api/session-search/index': { action: 'session-search.read' },
  'POST /api/session-search/reindex': { action: 'session-search.change' },
};
