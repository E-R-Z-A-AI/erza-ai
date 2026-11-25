import type { AccessTable } from '../access/index.ts';

export const browserAccess: AccessTable = {
  'GET /api/browser/sessions': { action: 'browser.read' },
  'POST /api/browser/sessions': { action: 'browser.control' },
  'GET /api/browser/sessions/:id': { action: 'browser.read' },
  'DELETE /api/browser/sessions/:id': { action: 'browser.control' },
  'GET /api/browser/sessions/:id/stream': { action: 'browser.read' },
  'POST /api/browser/sessions/:id/control': { action: 'browser.control' },
  'POST /api/browser/sessions/:id/input': { action: 'browser.control' },
  'POST /api/browser/sessions/:id/tabs': { action: 'browser.control' },
  'GET /api/browser/sessions/:id/actions': { action: 'browser.read' },
  'POST /api/projects/:id/tools/browser/:verb': { action: 'tools.call' },
};
