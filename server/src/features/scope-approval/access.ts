import type { AccessTable } from '../access/index.ts';

export const scopeApprovalAccess: AccessTable = {
  'GET /api/projects/:id/board/cards/:cid/scope-request': { action: 'board.read' },
  'POST /api/projects/:id/board/cards/:cid/scope-request/approve': { action: 'board.decide' },
  'POST /api/projects/:id/board/cards/:cid/scope-request/decline': { action: 'board.decide' },
};
