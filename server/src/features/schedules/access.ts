import type { AccessTable } from '../access/index.ts';

export const schedulesAccess: AccessTable = {
  'GET /api/schedules': { action: 'schedules.read' },
  'POST /api/schedules': { action: 'schedules.change' },
  'POST /api/schedules/cron-preview': { action: 'schedules.read' },
  'DELETE /api/schedules/:id': { action: 'schedules.change' },
  'PATCH /api/schedules/:id': { action: 'schedules.change' },
  'POST /api/schedules/:id/run': { action: 'schedules.change' },
};
