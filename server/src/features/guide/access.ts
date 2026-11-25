import type { AccessTable } from '../access/index.ts';

export const guideAccess: AccessTable = {
  'GET /api/guide': { action: 'guide.read' },
  'GET /api/guide/:slug': { action: 'guide.read' },
  'GET /guide-assets/:name': 'public',
};
