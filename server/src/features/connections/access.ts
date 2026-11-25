import type { AccessTable } from '../access/index.ts';

export const connectionsAccess: AccessTable = {
  'GET /api/connections': { action: 'connections.read' },
  'POST /api/connections': { action: 'connections.change' },
  'POST /api/connections/sign-in': { action: 'connections.change' },
  'PUT /api/connections/apps/:service': { action: 'connections.change' },
  'DELETE /api/connections/apps/:service': { action: 'connections.change' },
  'POST /api/connections/import': { action: 'connections.change' },
  'POST /api/connections/services': { action: 'connections.change' },
  'DELETE /api/connections/services/:id': { action: 'connections.change' },
  'POST /api/connections/:id/test': { action: 'connections.change' },
  'PUT /api/connections/:id/signing-secret': { action: 'connections.change' },
  'PUT /api/connections/:id/verify-token': { action: 'connections.change' },
  'DELETE /api/connections/:id': { action: 'connections.change' },
  'PUT /api/connections/:id/projects': { action: 'connections.change' },
  'GET /oauth/connections/callback': 'public',
  'POST /hooks/services/:cid': 'public',
  'GET /hooks/services/:cid': 'public',
};
