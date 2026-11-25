import type { AccessTable } from '../access/index.ts';

export const exportAccess: AccessTable = {
  'POST /api/workflows/:wid/export': { action: 'workflows.change' },
  'POST /api/workflows/:wid/export-preview': { action: 'workflows.read' },
  'GET /api/workflows/:wid/export-summary': { action: 'workflows.read' },
  'POST /api/workflows/:wid/export.zip': { action: 'workflows.change' },
  'GET /api/workflows/:wid/export.zip': { action: 'workflows.change' },
  'POST /api/workflow-imports': { action: 'workflows.change' },
  'DELETE /api/workflow-imports/:iid': { action: 'workflows.change' },
};
