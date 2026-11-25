import type { AccessTable } from '../access/index.ts';

export const dynamicAccess: AccessTable = {
  'GET /api/workflow-chats': { action: 'workflows.read' },
  'GET /api/workflow-knowledge-sources': { action: 'workflows.read' },
  'POST /api/workflows/draft-from-prompt': { action: 'workflows.change' },
  'POST /api/workflows/:wid/chat': { action: 'workflows.run' },
  'POST /hooks/workflows/runs/:rid/resume/:nid': 'public',
  'POST /hooks/workflows/runs/:rid/message': 'public',
  'GET /hooks/workflows/runs/:rid/conversation': 'public',
};
