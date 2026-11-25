import type { AccessTable } from '../access/index.ts';

export const restoreAccess: AccessTable = {
  'GET /api/projects/:id/restore-points': { action: 'restore.read' },
  'GET /api/projects/:id/restore-points/:point': { action: 'restore.read' },
  'POST /api/projects/:id/restore-points/:point/restore': { action: 'restore.change' },
};
