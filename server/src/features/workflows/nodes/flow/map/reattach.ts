import type { DynamicBindings } from '../../../engine/dynamic-port.ts';
import type { MapHeld } from './step.ts';

// A retry claimed its item but never recorded a run (the process stopped between): start it under the same key, which returns the run if it was made.
export async function reattach(h: MapHeld, parent: Parameters<DynamicBindings['startChild']>[0]['parent'], d: DynamicBindings): Promise<void> {
  const rows = await d.items.unattached(parent.id, h.key);
  for (const r of rows) {
    const [input] = await d.items.inputs(parent.id, h.key, r.idx, 1);
    const child = await d.startChild({ workflowId: h.workflowId, input: input as Record<string, unknown>, from: 'node', key: `map:${h.key}:${r.idx}:try:${r.attempts}`, parent, item: { index: r.idx, label: r.label, parallel: h.concurrency > 1, ...r.facts } });
    await d.items.restarted(parent.id, h.key, r.idx, child);
  }
}
