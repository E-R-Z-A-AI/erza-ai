import type { AccessTable } from '../access/index.ts';

export const approvalChannelsAccess: AccessTable = {
  'GET /api/approval-channels': { action: 'approvals.channels.read' },
  'PUT /api/approval-channels/telegram/token': { action: 'approvals.channels.change' },
  'POST /api/approval-channels/telegram/pair': { action: 'approvals.channels.change' },
  'DELETE /api/approval-channels/telegram/pair': { action: 'approvals.channels.change' },
  'DELETE /api/approval-channels/telegram': { action: 'approvals.channels.change' },
  'POST /api/approval-channels/telegram/resend': { action: 'approvals.channels.change' },
  'POST /api/approval-channels/telegram/resume': { action: 'approvals.channels.change' },
};
