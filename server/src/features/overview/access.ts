import type { AccessTable } from '../access/index.ts';

export const overviewAccess: AccessTable = {
  'GET /api/projects/:id/overview': { action: 'overview.read' },
  'POST /api/projects/:id/report': { action: 'overview.change' },
};
