import type { AccessTable } from '../access/index.ts';

export const kitNumbersAccess: AccessTable = {
  'GET /api/kit-drafts': { action: 'kit-numbers.read' },
  'POST /api/kit-drafts/:id/apply': { action: 'kit-numbers.change' },
  'POST /api/kit-drafts/:id/reject': { action: 'kit-numbers.change' },
  'GET /api/kit-numbers': { action: 'kit-numbers.read' },
  'GET /api/kit-proposals': { action: 'kit-numbers.read' },
  'POST /api/projects/:id/kit-proposals/accept': { action: 'kit-numbers.change' },
  'POST /api/projects/:id/kit-proposals/reject': { action: 'kit-numbers.change' },
  'POST /api/projects/:id/weekly-report': { action: 'kit-numbers.change' },
  'GET /api/weekly-reports': { action: 'kit-numbers.read' },
};
