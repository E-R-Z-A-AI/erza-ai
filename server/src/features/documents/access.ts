import type { AccessTable } from '../access/index.ts';

export const documentsAccess: AccessTable = {
  'POST /api/documents/ask': { action: 'documents.change' },
  'POST /api/documents/search': { action: 'documents.change' },
  'GET /api/projects/:id/documents': { action: 'documents.read' },
  'POST /api/projects/:id/documents/reindex': { action: 'documents.change' },
};
