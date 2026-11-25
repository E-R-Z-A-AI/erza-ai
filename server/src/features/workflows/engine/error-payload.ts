import type { WorkflowDefinition, WorkflowNode } from '../../../../../contracts/workflows.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import { write, type Vars } from './graph.ts';

export interface ErrorPayload { nodeId: string; nodeType: string; message: string; attempts: number; at: string }

const KEY_CHARS = 64;

export const errorKey = (nodeId: string): string => `${nodeId.toLowerCase().replace(/[^a-z0-9_]/g, '_')}_error`.slice(-KEY_CHARS);

export const writesError = (node: Pick<WorkflowNode, 'onError'>): boolean => node.onError === 'continue' || typeof node.onError === 'object';

// No stack, request or response body: only ids, a redacted and cut message, a count and a time.
export function errorPayload(node: WorkflowNode, message: string, attempts: number, chars: number | undefined, now: Date): ErrorPayload {
  const clean = redactSecrets(message).text;
  return { nodeId: node.id, nodeType: node.type, message: chars === undefined ? clean : clean.slice(0, chars), attempts, at: now.toISOString() };
}

// Written only when the workflow declares the key; the route is followed either way.
export function routeError(def: WorkflowDefinition, vars: Vars, node: WorkflowNode, payload: ErrorPayload): void {
  const key = errorKey(node.id);
  if (writesError(node) && def.state[key]) write(def, vars, { [key]: payload });
}
