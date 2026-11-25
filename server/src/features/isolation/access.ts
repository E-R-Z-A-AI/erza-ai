import type { AccessTable } from '../access/index.ts';

export const isolationAccess: AccessTable = {
  'GET /api/isolation/orphans': { action: 'isolation.read' },
  'POST /api/isolation/orphans/remove': { action: 'isolation.change' },
  'GET /api/isolation/sessions/:sid': { action: 'isolation.read' },
  'POST /api/isolation/sessions/:sid/discard': { action: 'isolation.change' },
  'POST /api/isolation/sessions/:sid/keep': { action: 'isolation.change' },
  'POST /api/isolation/sessions/:sid/merge': { action: 'isolation.change' },
};
