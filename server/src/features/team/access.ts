import type { AccessTable } from '../access/index.ts';

export const teamAccess: AccessTable = {
  'POST /api/projects/:id/tools/team/ask': { action: 'tools.call' },
  'POST /api/projects/:id/tools/team/cancel': { action: 'tools.call' },
  'POST /api/projects/:id/tools/team/delegate': { action: 'tools.call' },
  'POST /api/projects/:id/tools/team/list': { action: 'tools.call' },
  'POST /api/projects/:id/tools/team/result': { action: 'tools.call' },
  'POST /api/projects/:id/tools/team/status': { action: 'tools.call' },
  'GET /api/sessions/:sid/team': { action: 'team.read' },
};
