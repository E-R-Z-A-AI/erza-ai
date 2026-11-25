import type { ApprovalCard } from '../../../../../contracts/inbox.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import type { InterruptRow } from './run-store.ts';

export interface ApprovalLook {
  workflowName: (workflowId: string) => string | null;
  previous: (runId: string, nodeId: string) => Promise<Record<string, unknown> | null>;
  previewChars: number;
  stepType?: (workflowId: string, versionId: string, nodeId: string) => Promise<string | null>;
}

const shown = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

export async function approvalCards(rows: (InterruptRow & { workflowId: string; versionId?: string })[], look: ApprovalLook): Promise<ApprovalCard[]> {
  return Promise.all(rows.map(async (r): Promise<ApprovalCard> => {
    const risk = r.interrupt.risk ?? null;
    const wrote = risk ? null : await look.previous(r.runId, r.nodeId).catch(() => null);
    const raw = wrote ? Object.entries(wrote).map(([k, v]) => `${k}: ${shown(v)}`).join('; ') : '';
    const stepType = r.versionId && look.stepType ? await look.stepType(r.workflowId, r.versionId, r.nodeId).catch(() => null) : null;
    const preview = redactSecrets(raw.length > look.previewChars ? `${raw.slice(0, look.previewChars)}...` : raw).text;
    return {
      runId: r.runId, interruptId: r.id, workflowId: r.workflowId, workflowName: look.workflowName(r.workflowId) ?? 'Workflow', step: r.nodeId, stepType,
      question: redactSecrets(r.interrupt.question).text,
      why: risk ? 'This step would act outside ERZA, so it waits for you first.' : 'The workflow stops at this step until you decide.',
      preview,
      onApprove: risk ?? 'The workflow continues on its Approved path.',
      onReject: risk ? 'Nothing is run. The workflow takes its Rejected path.' : 'The workflow takes its Rejected path.',
      risk, dueAt: r.dueAt, since: r.createdAt,
      canNote: true,
      remember: r.interrupt.remember ? { hours: r.interrupt.remember.hours } : null,
    };
  }));
}
