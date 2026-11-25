import type { AccessTable } from '../access/index.ts';

export const workspaceAccess: AccessTable = {
  'GET /api/workspace': { action: 'workspace.read' },
};
