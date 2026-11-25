import type { AccessTable } from '../../access/index.ts';

// Public to the token guard: each route proves its caller itself (a signature, a token, a CSRF token or a signed page address).
export const triggersAccess: AccessTable = {
  'GET /hooks/workflows/:wid': 'public',
  'GET /forms/:wid': 'public',
  'POST /forms/:wid': 'public',
  'GET /forms/runs/:rid/:nid': 'public',
  'POST /forms/runs/:rid/:nid': 'public',
};
