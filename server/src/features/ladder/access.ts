import type { AccessTable } from '../access/index.ts';

export const ladderAccess: AccessTable = {
  'GET /api/ladder': { action: 'ladder.read' },
  'DELETE /api/ladder/approvals/:kind': { action: 'ladder.change' },
  'POST /api/ladder/approvals/:kind': { action: 'ladder.change' },
};
