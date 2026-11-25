import type { AccessTable } from '../access/index.ts';

export const inboxAccess: AccessTable = {
  'GET /api/inbox': { action: 'inbox.read' },
  'POST /api/inbox/dismiss': { action: 'inbox.change' },
};
