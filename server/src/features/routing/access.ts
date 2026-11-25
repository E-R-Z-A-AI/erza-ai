import type { AccessTable } from '../access/index.ts';

export const routingAccess: AccessTable = {
  'POST /api/agents/auto': { action: 'routing.change' },
  'GET /api/agents/choices': { action: 'routing.read' },
  'GET /api/routing/policy': { action: 'routing.read' },
  'GET /api/routing/executors': { action: 'routing.read' },
  'GET /api/routing/report': { action: 'routing.read' },
  'GET /api/routing/proposals': { action: 'routing.read' },
  'POST /api/routing/proposals/apply': { action: 'routing.policy' },
  'POST /api/routing/decide': { action: 'routing.change' },
  'POST /api/routing/escalate': { action: 'routing.change' },
  'POST /api/routing/instructions/compile': { action: 'routing.policy' },
  'PUT /api/routing/policy/:level': { action: 'routing.policy' },
  'PUT /api/routing/policy/:level/:id': { action: 'routing.policy' },
  'DELETE /api/routing/policy/:level': { action: 'routing.policy' },
  'DELETE /api/routing/policy/:level/:id': { action: 'routing.policy' },
  'PUT /api/models/catalog/:provider/:id': { action: 'models.change' },
};
