import { approvalToItem } from '../../../../../contracts/inbox.ts';
import type { InboxItem } from '../../../../../contracts/api.ts';
import { approvalCards, type ApprovalLook } from './approval-card.ts';
import type { InterruptRow } from './run-store.ts';

export type { ApprovalLook };

export async function approvalItems(rows: (InterruptRow & { workflowId: string; versionId?: string })[], look: ApprovalLook): Promise<InboxItem[]> {
  return (await approvalCards(rows, look)).map(approvalToItem);
}
