import type { AccessTable } from '../access/index.ts';

export const dataGuardAccess: AccessTable = {
  'GET /api/data-guard/boundary': { action: 'data-guard.read' },
  'GET /api/sessions/:id/data-labels': { action: 'data-guard.read' },
  'POST /api/sessions/:id/data-labels/:label/clear': { action: 'data-guard.change' },
};
