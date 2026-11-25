import type { AccessTable } from '../access/index.ts';

export const agentToolsAccess: AccessTable = {
  'POST /api/projects/:id/tools/file-outline': { action: 'tools.call' },
  'POST /api/projects/:id/tools/impact': { action: 'tools.call' },
  'POST /api/projects/:id/tools/knowledge-search': { action: 'tools.call' },
  'POST /api/projects/:id/tools/memory-recall': { action: 'tools.call' },
  'POST /api/projects/:id/tools/ocr': { action: 'tools.call' },
  'POST /api/projects/:id/tools/related-files': { action: 'tools.call' },
  'POST /api/projects/:id/tools/transcribe': { action: 'tools.call' },
};
