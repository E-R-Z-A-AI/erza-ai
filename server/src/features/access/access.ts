import { limitsAccess } from './limits-routes.ts';
import type { AccessTable } from './types.ts';

export const accessAccess: AccessTable = {
  'GET /api/me/capabilities': { action: 'access.read' },
  ...limitsAccess,
};
