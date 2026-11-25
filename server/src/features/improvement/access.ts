import type { AccessTable } from '../access/index.ts';

export const improvementAccess: AccessTable = {
  'GET /api/improvement': { action: 'improvement.read' },
  'POST /api/improvement/:id/approve': { action: 'improvement.change' },
  'POST /api/improvement/:id/reject': { action: 'improvement.change' },
};
