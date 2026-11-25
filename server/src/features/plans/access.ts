import type { AccessTable } from '../access/index.ts';

export const plansAccess: AccessTable = {
  'GET /api/plans/:pid': { action: 'plans.read' },
  'POST /api/plans/:pid/approve': { action: 'plans.change' },
  'POST /api/plans/:pid/cancel': { action: 'plans.change' },
  'POST /api/plans/:pid/reject': { action: 'plans.change' },
  'POST /api/projects/:id/plans': { action: 'plans.change' },
};
