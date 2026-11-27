import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';

// continueFrom must name another persona step of the same persona that always runs before this one, in the same definition (so the same item run).
export function continueFromIssue(def: WorkflowDefinition, nodeId: string): string | null {
  const me = def.nodes.find((n) => n.id === nodeId);
  const c = me?.config as { continueFrom?: string; personaId?: string } | undefined;
  if (!me || !c?.continueFrom) return null;
  const from = def.nodes.find((n) => n.id === c.continueFrom);
  if (!from) return `continueFrom names "${c.continueFrom}", which is not a step of this workflow.`;
  if (from.id === me.id) return 'continueFrom cannot name the step itself.';
  if (from.type !== 'agent.persona') return `continueFrom names "${from.id}", which is not a persona step; only a persona step has a session to continue.`;
  if ((from.config as { personaId?: string }).personaId !== c.personaId) return `continueFrom names "${from.id}", which runs as another persona; a session is continued only by the persona that started it.`;
  const seen = new Set<string>([from.id]);
  for (const id of seen) for (const e of def.edges) if (e.from === id && !seen.has(e.to)) seen.add(e.to);
  return seen.has(me.id) ? null : `continueFrom names "${from.id}", which does not run before this step.`;
}
