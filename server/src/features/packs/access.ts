import type { AccessTable } from '../access/index.ts';

export const packsAccess: AccessTable = {
  'GET /api/catalog/overlaps': { action: 'packs.read' },
  'GET /api/catalog/plugins': { action: 'packs.read' },
  'GET /api/packs': { action: 'packs.read' },
  'DELETE /api/packs/:id': { action: 'packs.change' },
  'POST /api/packs/:id/fetch': { action: 'packs.change' },
  'POST /api/packs/:id/register': { action: 'packs.change' },
  'GET /api/packs/:id/review': { action: 'packs.read' },
  'POST /api/packs/yours': { action: 'packs.change' },
  'DELETE /api/packs/yours/:id': { action: 'packs.change' },
  'PATCH /api/packs/yours/:id': { action: 'packs.change' },
  'POST /api/packs/yours/:id/check': { action: 'packs.change' },
  'POST /api/packs/yours/:id/repin': { action: 'packs.change' },
  'POST /api/packs/yours/discover': { action: 'packs.change' },
};
