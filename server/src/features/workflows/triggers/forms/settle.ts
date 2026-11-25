import { TERMINAL } from '../../engine/port.ts';
import type { RunStore } from '../../engine/run-store.ts';
import type { WorkflowStore } from '../../store.ts';
import type { FormSigner } from './signer.ts';

export interface SettleDeps { store: Pick<RunStore, 'get' | 'interruptsOf'>; workflows: Pick<WorkflowStore, 'version'>; signer: FormSigner; waitMs: number; pollMs: number }

export const pagePath = (runId: string, nodeId: string, t: string) => `/forms/runs/${encodeURIComponent(runId)}/${encodeURIComponent(nodeId)}?t=${encodeURIComponent(t)}`;

// After a submit: the address of the next form page when the run parks on one in time; null shows the thank-you text. The run's output is never shown.
export async function settleForm(d: SettleDeps, runId: string, now: () => number = Date.now): Promise<string | null> {
  const end = now() + d.waitMs;
  for (;;) {
    const run = await d.store.get(runId);
    if (!run || TERMINAL.includes(run.status)) return null;
    if (run.status === 'waiting') {
      const open = (await d.store.interruptsOf(runId, 'open')).filter((i) => i.interrupt.waits?.kind === 'event');
      const nodes = (await d.workflows.version(run.workflowId, run.versionId)).definition.nodes;
      const page = open.find((i) => nodes.find((n) => n.id === i.nodeId)?.type === 'form.page');
      return page ? pagePath(runId, page.nodeId, await d.signer.capability(runId, page.nodeId, page.id)) : null;
    }
    if (now() >= end) return null;
    await new Promise((r) => setTimeout(r, Math.min(d.pollMs, Math.max(0, end - now()))));
  }
}
