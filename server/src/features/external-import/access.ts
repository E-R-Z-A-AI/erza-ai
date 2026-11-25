import type { AccessTable } from '../access/index.ts';

export const externalImportAccess: AccessTable = {
  'POST /api/external-imports/preview': { action: 'workflows.change' },
  'POST /api/external-imports': { action: 'workflows.change' },
  'DELETE /api/external-imports/:iid': { action: 'workflows.change' },
};
