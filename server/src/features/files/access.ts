import type { AccessTable } from '../access/index.ts';

export const filesAccess: AccessTable = {
  'POST /api/files': { action: 'files.write' },
  'GET /api/files/:fileId': { action: 'files.read' },
  'DELETE /api/files/:fileId': { action: 'files.write' },
};
