import type { AccessTable } from '../access/index.ts';

export const deliveryAccess: AccessTable = {
  'GET /api/delivery': { action: 'workflows.read' },
  'POST /api/delivery/clients': { action: 'workflows.change' },
  'DELETE /api/delivery/clients/:id': { action: 'workflows.change' },
  'POST /api/delivery/deployments': { action: 'workflows.change' },
  'GET /api/delivery/deployments/:id': { action: 'workflows.read' },
  'DELETE /api/delivery/deployments/:id': { action: 'workflows.change' },
  'PUT /api/delivery/deployments/:id/usage-token': { action: 'workflows.change' },
  'POST /api/delivery/deployments/:id/pull': { action: 'workflows.change' },
  'POST /api/delivery/deployments/:id/feedback': { action: 'workflows.change' },
};
