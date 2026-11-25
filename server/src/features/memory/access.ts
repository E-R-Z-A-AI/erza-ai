import type { AccessTable } from '../access/index.ts';

export const memoryAccess: AccessTable = {
  'GET /api/memory': { action: 'memory.read' },
  'POST /api/memory/check': { action: 'memory.change' },
  'PUT /api/memory/cloud-proposals': { action: 'memory.change' },
  'POST /api/memory/entries': { action: 'memory.change' },
  'DELETE /api/memory/entries/:id': { action: 'memory.change' },
  'PATCH /api/memory/entries/:id': { action: 'memory.change' },
  'PUT /api/memory/identity': { action: 'memory.change' },
  'DELETE /api/memory/import': { action: 'memory.change' },
  'GET /api/memory/import': { action: 'memory.read' },
  'POST /api/memory/import': { action: 'memory.change' },
  'POST /api/memory/import/preview': { action: 'memory.change' },
  'GET /api/memory/kit/:projectId': { action: 'memory.read' },
  'POST /api/memory/kit/:projectId/decisions': { action: 'memory.change' },
  'PUT /api/memory/paused': { action: 'memory.change' },
  'PUT /api/memory/projects/:id/excluded': { action: 'memory.change' },
  'POST /api/memory/proposed': { action: 'memory.change' },
  'POST /api/memory/proposed/:id/accept': { action: 'memory.change' },
  'POST /api/memory/proposed/:id/reject': { action: 'memory.change' },
  'POST /api/memory/proposed/accept-all': { action: 'memory.change' },
  'DELETE /api/memory/rejected': { action: 'memory.change' },
};
