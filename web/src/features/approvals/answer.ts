import type { ApprovalCard } from '../../../../contracts/inbox.ts';
import { api } from '../../shared/api.ts';

export type Decision = 'approve' | 'reject';

export function answerApproval(card: ApprovalCard, decision: Decision, value?: unknown): Promise<unknown> {
  return api(`/api/workflow-runs/${encodeURIComponent(card.runId)}/interrupts/${encodeURIComponent(card.interruptId)}`, { method: 'POST', body: { decision, ...(value === undefined ? {} : { value }) } });
}

// What happened, in the words the card shows after an answer.
export function outcomeWords(card: ApprovalCard, decision: Decision): string {
  if (decision === 'reject') return card.risk ? 'Rejected. Nothing was run. The workflow took its Rejected path.' : 'Rejected. The workflow took its Rejected path.';
  return card.risk ? `Approved. ERZA is running it now: ${card.risk}` : 'Approved. The workflow continues on its Approved path.';
}
