import type { Scope } from '../../access/index.ts';
import { mcpActions, type McpFacts } from './sources/mcp.ts';
import { presetActions } from './sources/preset.ts';
import { serviceActions, type ServiceFacts } from './sources/service.ts';
import { workflowActions, type WorkflowFacts } from './sources/workflow.ts';
import type { ActionDescriptor } from './port.ts';
import type { WorkflowPreset } from '../../../../../contracts/workflows.ts';

export interface CatalogueDeps { services: ServiceFacts; workflows: WorkflowFacts; mcp: McpFacts; presets: readonly WorkflowPreset[]; max: number; warn: (line: string) => void }

// Computed on each call; one broken source drops only its own rows, and says so in the log.
export async function listActions(d: CatalogueDeps, scope: Scope): Promise<ActionDescriptor[]> {
  const sources: [string, () => Promise<ActionDescriptor[]> | ActionDescriptor[]][] = [
    ['service', () => serviceActions(d.services)],
    ['workflow', () => workflowActions(d.workflows, scope, d.max)],
    ['mcp', () => mcpActions(d.mcp)],
    ['preset', () => presetActions(d.presets)],
  ];
  const rows = await Promise.all(sources.map(async ([name, list]) => {
    try { return await list(); } catch (e) { d.warn(`Action catalogue: the ${name} source failed: ${e instanceof Error ? e.message : String(e)}`); return []; }
  }));
  return rows.flat().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, d.max);
}
