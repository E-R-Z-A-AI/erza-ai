import type { AccessTable } from '../access/index.ts';

export const artifactsAccess: AccessTable = {
  'GET /api/projects/:id/artifact': { action: 'artifacts.read' },
  'GET /api/projects/:id/artifact/change': { action: 'artifacts.read' },
  'POST /api/projects/:id/artifact/preview': { action: 'artifacts.change' },
  'POST /api/projects/:id/artifact/reveal': { action: 'artifacts.change' },
  'GET /api/projects/:id/artifacts': { action: 'artifacts.read' },
  'GET /api/projects/:id/artifacts/outputs': { action: 'artifacts.read' },
  'GET /api/projects/:id/comments': { action: 'artifacts.read' },
  'POST /api/projects/:id/comments': { action: 'artifacts.change' },
  'DELETE /api/projects/:id/comments/:cid': { action: 'artifacts.change' },
  'PATCH /api/projects/:id/comments/:cid': { action: 'artifacts.change' },
  'POST /api/projects/:id/comments/message': { action: 'artifacts.change' },
  'GET /preview/:ticket': 'public',
};
