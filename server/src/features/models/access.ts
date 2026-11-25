import type { AccessTable } from '../access/index.ts';

export const modelsAccess: AccessTable = {
  'GET /api/models': { action: 'models.read' },
  'PUT /api/models/:category': { action: 'models.change' },
  'POST /api/models/:category/consent': { action: 'models.change' },
  'POST /api/models/:category/revoke': { action: 'models.change' },
  'POST /api/models/:category/test': { action: 'models.change' },
  'GET /api/models/catalog': { action: 'models.read' },
  'GET /api/models/setup': { action: 'models.read' },
};
