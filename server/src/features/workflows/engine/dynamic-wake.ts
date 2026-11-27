import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import { messageText, withMessage } from './chat-turns.ts';
import { mapPendingOf, type MapHeld } from '../nodes/flow/map/step.ts';
import type { Parked, Vars } from './graph.ts';
import { TERMINAL, type Waits } from './port.ts';
import type { InterruptRow, RunStore } from './run-store.ts';
import type { Outcome } from './steps.ts';

async function chatAnswered(runs: RunStore, node: WorkflowNode, row: InterruptRow): Promise<Outcome> {
  const c = node.config as { output: string; history: string };
  const text = messageText(row.decision!.value);
  const run = await runs.get(row.runId);
  const held = (run?.vars as Vars | undefined)?.values[c.history];
  const list = withMessage(Array.isArray(held) ? held : [], { role: 'user', text, at: new Date().toISOString() }, Number.MAX_SAFE_INTEGER);
  return { port: 'next', writes: { [c.output]: text, [c.history]: list } };
}

// Whether a map's children or a wait for an event has an end to act on; null while it goes on.
export async function dynamicWake(runs: RunStore, node: WorkflowNode, waits: Waits, row: InterruptRow, parked: Parked): Promise<{ outcome: Outcome } | null> {
  if (waits.kind === 'children') {
    const held = parked.state as MapHeld;
    if (!held.inputs && (await runs.maps.unattached(row.runId, held.key)).length) return { outcome: { port: null } };
    const pending = await mapPendingOf(runs, row.runId, held);
    // None left to wait for: a retry that was refused gave its item back, so the map looks again.
    if (!pending.length) return { outcome: { port: null } };
    for (const id of pending) {
      const child = await runs.get(id);
      if (child && TERMINAL.includes(child.status)) return { outcome: { port: null } };
    }
    return null;
  }
  if (row.decision && (row.state === 'answering' || row.state === 'answered')) {
    if (node.type === 'chat.reply_wait') return { outcome: await chatAnswered(runs, node, row) };
    if (node.type === 'chat.handoff') return { outcome: { port: (row.decision.value as { handoff?: unknown } | null)?.handoff === 'back' ? 'back' : 'timeout' } };
    return { outcome: { port: 'next', writes: { [(node.config as { output: string }).output]: row.decision.value ?? null } } };
  }
  return row.dueAt !== null && row.dueAt <= Date.now() ? { outcome: { port: 'timeout' } } : null;
}
