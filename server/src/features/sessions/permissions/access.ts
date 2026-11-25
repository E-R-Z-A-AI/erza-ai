import type { AccessTable } from '../../access/index.ts';

export const permissionsAccess: AccessTable = {
  'GET /api/projects/:id/permissions': { action: 'sessions.read' },
  'GET /api/projects/:id/permissions/why': { action: 'sessions.read' },
  'POST /api/projects/:id/permissions/test': { action: 'sessions.change' },
};
