import type { AccessTable } from '../access/index.ts';

export const dashboardAccess: AccessTable = {
  'GET /api/dashboard': { action: 'dashboard.read' },
  'GET /api/dashboard/activity': { action: 'dashboard.read' },
  'GET /api/dashboard/sessions': { action: 'dashboard.read' },
};
