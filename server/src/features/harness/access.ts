import type { AccessTable } from '../access/index.ts';

export const harnessAccess: AccessTable = {
  'GET /api/kit': { action: 'harness.read' },
  'GET /api/kit/changes': { action: 'harness.read' },
  'GET /api/operations/:opId': { action: 'harness.read' },
  'POST /api/operations/:opId/cancel': { action: 'harness.change' },
  'GET /api/projects/:id/kit': { action: 'harness.read' },
  'GET /api/projects/:id/kit-plan': { action: 'harness.read' },
  'GET /api/projects/:id/kit/file': { action: 'harness.read' },
  'GET /api/projects/:id/kit/replace-plan': { action: 'harness.read' },
  'GET /api/projects/:id/operations': { action: 'harness.read' },
  'GET /api/projects/:id/harness/streams': { action: 'harness.read' },
  'POST /api/projects/:id/harness/streams/:sid/close': { action: 'harness.change' },
  'POST /api/projects/:id/operations': { action: 'harness.change' },
};
