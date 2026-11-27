import type { AccessTable } from '../access/index.ts';

export const authAccess: AccessTable = {
  'POST /api/pairing': { action: 'auth.change' },
  'POST /api/pairing/device': { action: 'auth.change' },
  'POST /api/pairing/revoke-all': { action: 'auth.change' },
  'GET /pair': 'public',
};
