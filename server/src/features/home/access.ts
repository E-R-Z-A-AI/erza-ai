import type { AccessTable } from '../access/index.ts';

export const homeAccess: AccessTable = {
  'GET /api/home': { action: 'home.read' },
  'GET /api/home/extras': { action: 'home.read' },
};
