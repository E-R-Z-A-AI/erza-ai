import type { Scope } from '../../access/index.ts';
import type { AgentToolHandle } from '../agent/tools/handle.ts';
import type { Need, Risk } from '../nodes/module.ts';

// service:<serviceId>/<actionId> · workflow:<workflowId> · mcp:<connectionId>/<tool> · preset:<presetId>
export type ActionId = `${'service' | 'workflow' | 'mcp' | 'preset'}:${string}`;

export interface ActionDescriptor {
  id: ActionId;
  title: string;
  summary: string;
  inputSchema: Record<string, unknown>;
  needs: readonly Need[];
  risk: Risk | null;
  // The output holds text other people wrote (mail, posts, search results); it reaches a model fenced.
  untrusted?: true;
  // Present when the action cannot be used now, such as an unconnected service.
  unavailable?: string;
}

export interface ActionCatalogue {
  list(scope: Scope, projectId: string | null): Promise<ActionDescriptor[]>;
  // The runtime form an agent, the MCP server or the CLI calls; the same shape agent tools use today.
  open(id: ActionId, scope: Scope, projectId: string | null): Promise<AgentToolHandle>;
}
