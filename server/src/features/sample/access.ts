import type { AccessTable } from '../access/index.ts';

export const sampleAccess: AccessTable = {
  'GET /api/sample': { action: 'sample.read' },
  'POST /api/sample': { action: 'sample.change' },
  'PUT /api/sample/totals': { action: 'sample.change' },
  'DELETE /api/sample': { action: 'sample.change' },
};
