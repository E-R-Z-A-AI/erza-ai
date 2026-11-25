import type { AccessTable } from '../access/index.ts';

export const apiProvidersAccess: AccessTable = {
  'GET /api/providers': { action: 'api-providers.read' },
  'POST /api/providers': { action: 'api-providers.change' },
  'DELETE /api/providers/:id': { action: 'api-providers.change' },
  'PUT /api/providers/:id': { action: 'api-providers.change' },
  'POST /api/providers/:id/consent': { action: 'api-providers.change' },
  'DELETE /api/providers/:id/key': { action: 'api-providers.change' },
  'PUT /api/providers/:id/key': { action: 'api-providers.change' },
  'GET /api/providers/:id/models': { action: 'api-providers.read' },
  'DELETE /api/providers/:id/pull': { action: 'api-providers.change' },
  'GET /api/providers/:id/pull': { action: 'api-providers.read' },
  'POST /api/providers/:id/pull': { action: 'api-providers.change' },
  'POST /api/providers/:id/revoke': { action: 'api-providers.change' },
  'POST /api/providers/:id/test': { action: 'api-providers.change' },
  'GET /api/providers/local': { action: 'api-providers.read' },
};
