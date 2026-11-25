import type { AccessTable } from '../access/index.ts';

export const whatRunsAccess: AccessTable = {
  'GET /api/projects/:id/runs': { action: 'what-runs.read' },
  'POST /api/projects/:id/runs/accept': { action: 'what-runs.change' },
  'PUT /api/projects/:id/runs/study': { action: 'what-runs.change' },
};
