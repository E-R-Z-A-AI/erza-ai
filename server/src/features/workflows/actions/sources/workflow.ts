import type { WorkflowDefinition } from '../../../../../../contracts/workflows.ts';
import type { Need, NodeModule } from '../../nodes/module.ts';
import type { ActionDescriptor } from '../port.ts';

export interface WorkflowFacts {
  list: () => Promise<{ id: string; name: string; scope: { kind: string; id: string }; publishedVersionId: string | null; active: boolean }[]>;
  definition: (workflowId: string, versionId: string) => Promise<WorkflowDefinition>;
  module: (type: string) => NodeModule | undefined;
}

// A published workflow in the caller's scope; what it needs is the union of its steps' needs. Risk is read on the safe side: any step that reaches out counts, since a service action's risk is only known from its connection.
export async function workflowActions(f: WorkflowFacts, scope: { kind: string; id: string }, max: number): Promise<ActionDescriptor[]> {
  const own = (await f.list()).filter((w) => w.scope.kind === scope.kind && w.scope.id === scope.id).slice(0, max);
  return Promise.all(own.map(async (w): Promise<ActionDescriptor> => {
    const base = { id: `workflow:${w.id}` as const, title: w.name, summary: `Runs the workflow ${w.name}.` };
    if (!w.publishedVersionId) return { ...base, inputSchema: { type: 'object', properties: {} }, needs: [], risk: null, unavailable: 'It has no published version.' };
    const def = await f.definition(w.id, w.publishedVersionId);
    const needs = new Set<Need>();
    let risky = false;
    for (const n of def.nodes) {
      const mod = f.module(n.type);
      mod?.traits.needs.forEach((x) => needs.add(x));
      if (!mod || mod.traits.riskFor?.(n.config) != null || mod.traits.needs.includes('network') || mod.traits.needs.includes('outbound')) risky = true;
    }
    return { ...base, inputSchema: def.inputs, needs: [...needs].sort(), risk: risky ? 'send' : null, ...(w.active ? {} : { unavailable: 'It is switched off.' }) };
  }));
}
