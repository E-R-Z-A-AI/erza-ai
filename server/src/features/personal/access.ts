import type { AccessTable } from '../access/index.ts';

export const personalAccess: AccessTable = {
  'POST /api/personal': { action: 'personal.change' },
  'GET /api/personal/status': { action: 'personal.read' },
  'POST /api/personal/answer': { action: 'personal.read' },
  'POST /api/personal/answers/:id/mark': { action: 'personal.change' },
  'GET /api/personal/answers/summary': { action: 'personal.read' },
  'GET /api/personal/handoffs': { action: 'personal.read' },
  'DELETE /api/personal/handoffs/:hid': { action: 'personal.change' },
  'POST /api/personal/handoffs/:hid/confirm': { action: 'personal.change' },
  'POST /api/projects/:id/tools/personal/conversations': { action: 'tools.call' },
  'POST /api/projects/:id/tools/personal/everything': { action: 'tools.call' },
  'POST /api/projects/:id/tools/personal/handoff': { action: 'tools.call' },
  'POST /api/projects/:id/tools/personal/knowledge-search': { action: 'tools.call' },
  'POST /api/projects/:id/tools/personal/projects': { action: 'tools.call' },
};
