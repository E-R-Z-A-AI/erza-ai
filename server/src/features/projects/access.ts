import type { AccessTable } from '../access/index.ts';

export const projectsAccess: AccessTable = {
  'GET /api/folders': { action: 'projects.read' },
  'GET /api/projects': { action: 'projects.read' },
  'POST /api/projects': { action: 'projects.change' },
  'DELETE /api/projects/:id': { action: 'projects.change' },
  'PATCH /api/projects/:id': { action: 'projects.change' },
  'POST /api/projects/discover': { action: 'projects.change' },
  'POST /api/projects/inspect': { action: 'projects.read' },
  'GET /api/projects/:id/scope': { action: 'projects.read' },
  'GET /api/projects/:id/workflows': { action: 'workflows.read' },
};
