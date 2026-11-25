import type { AccessTable } from '../access/index.ts';

export const auditAccess: AccessTable = {
  'GET /api/audit': { action: 'audit.read' },
};
