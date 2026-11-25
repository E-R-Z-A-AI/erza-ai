import type { AccessTable } from '../access/index.ts';

export const agentsAccess: AccessTable = {
  'POST /api/agents/probe': { action: 'agents.change' },
  'GET /api/agents/profiles': { action: 'agents.read' },
  'POST /api/agents/profiles': { action: 'agents.change' },
  'DELETE /api/agents/profiles/:id': { action: 'agents.change' },
  'GET /api/agents/profiles/:id': { action: 'agents.read' },
  'PUT /api/agents/profiles/:id': { action: 'agents.change' },
  'POST /api/agents/profiles/:id/probe': { action: 'agents.change' },
};
