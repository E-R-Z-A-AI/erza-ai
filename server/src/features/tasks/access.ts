import type { AccessTable } from '../access/index.ts';

export const tasksAccess: AccessTable = {
  'GET /api/projects/:id/tasks': { action: 'tasks.read' },
  'POST /api/projects/:id/tasks/:scope/:task/writes-check': { action: 'tasks.read' },
  'PATCH /api/projects/:id/tasks/:scope/:task': { action: 'tasks.change' },
  'PUT /api/projects/:id/tasks/:scope/:task/instructions': { action: 'tasks.change' },
};
