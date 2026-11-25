import type { AccessTable } from '../access/index.ts';

export const evidenceAccess: AccessTable = {
  'GET /api/sessions/:sid/evidence': { action: 'evidence.read' },
  'POST /api/sessions/:sid/evidence/approval': { action: 'evidence.change' },
};
