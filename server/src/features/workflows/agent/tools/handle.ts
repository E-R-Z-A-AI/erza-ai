import type { Approval, AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import { redactSecrets } from '../../../../shared/redact.ts';
import type { Scope } from '../../../access/index.ts';
import type { McpToolSession } from '../../../mcp/index.ts';
import type { FlowBindings } from '../../engine/flow-port.ts';
import type { McpStepDeps } from '../../engine/mcp-step.ts';
import type { RuntimeBindings, StepKind, StepRequest } from '../../engine/port.ts';
import type { SignedRequestBinding } from '../../engine/service-step.ts';

export interface AgentToolHandle {
  key: string;
  description: string;
  inputSchema: Record<string, unknown>;
  // What a remembered approval is keyed on, with the workflow: the tool, never its arguments.
  grantKey: string;
  source: string;
  name: string;
  approval: Approval;
  denied?: string;
  gate: { kind: StepKind; tool?: string };
  // A reason ERZA never runs this call, whatever anyone approves.
  refuse?(args: unknown): string | null;
  // Whether this call needs a person under the "risky" approval policy.
  risky(args: unknown): boolean;
  call(args: unknown, signal: AbortSignal): Promise<unknown>;
}
export interface OpenedTools { handles: AgentToolHandle[]; close(): Promise<void> }

export interface ToolDeps {
  mcp: { openTools(refs: { connectionId: string; tool: string }[], projectId: string | null): Promise<McpToolSession> };
  screen: McpStepDeps['screen'];
  http?: NonNullable<RuntimeBindings['http']>;
  code?: NonNullable<RuntimeBindings['code']>;
  workflows?: {
    describe(workflowId: string, scope: Scope): Promise<{ name: string; inputs: Record<string, unknown> } | null>;
    runChild(call: { workflowId: string; input: Record<string, unknown>; req: StepRequest; signal: AbortSignal }): Promise<unknown>;
  };
  flow?: FlowBindings;
  kits?: { get(id: string): Promise<{ id: string; tools: AgentTool[] } | null> };
  service?: NonNullable<RuntimeBindings['service']>;
  // A request tool signed with a connected account; present only where connections are wired.
  signedRequest?: SignedRequestBinding;
  // A connected account's action, for an action tool; null when the account or action is gone.
  serviceAction?: (connectionId: string, actionId: string) => { serviceId: string; serviceName: string; title: string; summary: string; input: Record<string, unknown>; risky: string | null; unavailable?: string } | null;
  // Longest source label on fenced untrusted text (ACC_UNTRUSTED_LABEL_CHARS).
  labelChars?: number;
  request?: { schemes: readonly string[]; bodyChars: number; patternChars: number };
  outputChars: number;
  // Most characters one read of a document returns; unset, as many as a tool result may hold.
  readChars?: number;
}

// Tool results that are not MCP text come back as JSON with secret-looking values hidden, cut to the step's output limit.
export function asResult(value: unknown, limit: number): string {
  const text = JSON.stringify(value ?? null) ?? 'null';
  return redactSecrets(text.length > limit ? `${text.slice(0, limit)}...[cut at ${limit} characters]` : text).text;
}
