import type { WorkflowNode } from '../../../../../contracts/workflows.ts';

const FIRST_OF: Record<string, string> = { 'flow.guard': 'pass', 'human.approval': 'approved', 'flow.loop': 'done', 'flow.until': 'done', 'flow.foreach': 'done' };
const ROUTERS = new Set(['flow.router', 'flow.ai_router']);

// The exit a switched-off step passes through. Kept free of the node registry: the exported runner ships this file. A loop is passed by its "done" exit, so it runs its body zero times.
export function mainExit(node: WorkflowNode): string | null {
  if (node.type === 'flow.end') return null;
  if (ROUTERS.has(node.type)) {
    const first = ((node.config as { cases?: unknown[] } | undefined)?.cases ?? [])[0];
    return typeof first === 'string' ? first : first && typeof (first as { name?: unknown }).name === 'string' ? (first as { name: string }).name : 'default';
  }
  if (node.type === 'model.ask_typed') { const c = node.config as { kind?: string; choices?: string[] } | undefined; return c?.kind === 'choice' ? (c.choices?.[0] ?? 'unsure') : c?.kind === 'score' ? 'next' : 'yes'; }
  return FIRST_OF[node.type] ?? 'next';
}
