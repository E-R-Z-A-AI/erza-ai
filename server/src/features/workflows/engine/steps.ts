import { PERMIT_PREFIX } from '../permissions/permit.ts';
import { randomUUID } from 'node:crypto';
import type { WorkflowEdge, WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { RunRow } from './run-store.ts';
import type { AgentResume, Field, Interrupt, InterruptAnswer, InterruptDecision, RuntimeBindings, RuntimeStepHandle, StepKind, StepRequest } from './port.ts';
import type { Graph, Vars } from './graph.ts';

export interface NodeContext {
  run: RunRow;
  node: WorkflowNode;
  port: string;
  vars: Vars;
  graph: Graph;
  bindings: RuntimeBindings;
  attempt: number;
  signal: AbortSignal;
  request: StepRequest;
  resume?: AgentResume;
  onHandle: (handle: RuntimeStepHandle) => void;
  evaluate: (expression: { lang: string; src: string }, extra?: Record<string, unknown>) => unknown;
  // What a step that parked kept, handed back when it goes on.
  held?: unknown;
}

export interface Outcome {
  port: string | null;
  edges?: WorkflowEdge[];
  writes?: Record<string, unknown>;
  costUsd?: number | null;
  tokens?: { inputTokens: number; outputTokens: number };
  // The step finished but is not sure of its answer; the run view says so.
  unsure?: string;
  // The node runs again, entering by this port: how an approved tool call proceeds.
  requeue?: string;
  park?: { interruptId: string; interrupt: Interrupt; dueAt: number | null; state?: unknown };
}

export type Executor = (ctx: NodeContext) => Promise<Outcome> | Outcome;
export const cfg = <T>(node: WorkflowNode) => (node.config ?? {}) as T;
export const next: Outcome = { port: 'next' };

export function withContext(prompt: string, ctx: NodeContext): string {
  const held = Object.fromEntries(Object.entries(ctx.vars.values).filter(([, v]) => v !== null));
  return `${prompt}\n\nInputs: ${JSON.stringify(ctx.run.input ?? null)}${Object.keys(held).length ? `\nState: ${JSON.stringify(held)}` : ''}`;
}

// A model sometimes opens its reply by echoing the name of an input it was given ("state.hits:"); a person should not see it.
export function withoutKeyEcho(reply: string, ctx: NodeContext): string {
  const keys = Object.keys(ctx.vars.values).filter((k) => /^\w+$/.test(k));
  if (!keys.length) return reply;
  return reply.replace(new RegExp(`^\\s*(?:\\*\\*)?(?:state\\.)?(?:${keys.join('|')})(?:\\*\\*)?\\s*:\\s*(?:\\*\\*)?\\s*`), '');
}

// A step that never asked for a price cost nothing; one that did and got none is unpriced (null).
export const costOf = (outcome: Outcome): number | null => (outcome.costUsd === undefined ? 0 : outcome.costUsd);

export const tokensOf = (outcome: Outcome): { tokens?: { inputTokens: number; outputTokens: number } } => (outcome.tokens ? { tokens: outcome.tokens } : {});

export interface StepExecutor { run: Executor; idempotent: boolean; idempotentFor?: (node: WorkflowNode) => boolean; step?: StepKind }
export const isIdempotent = (exec: StepExecutor, node: WorkflowNode): boolean => exec.idempotentFor?.(node) ?? exec.idempotent;

const isExpression = (v: unknown): v is { lang: string; src: string } => !!v && typeof v === 'object' && 'src' in v && 'lang' in v;
export const fieldOf = (ctx: NodeContext, v: unknown): Field => (isExpression(v) ? { value: ctx.evaluate(v) } : typeof v === 'string' ? { literal: v } : { value: v });
export const fieldsOf = (ctx: NodeContext, map: Record<string, unknown> | undefined): Record<string, Field> => Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [k, fieldOf(ctx, v)]));
export const askToRun = (question: string, remember?: Interrupt['remember'], risk?: string): NonNullable<Outcome['park']> => {
  const id = randomUUID();
  const interrupt: Interrupt = { id, question, allowed: ['approve', 'reject'], timeoutMs: null, timeoutDecision: null, ...(remember ? { remember } : {}), ...(risk ? { risk } : {}) };
  return { interruptId: id, interrupt, dueAt: null };
};

export const askToPermit = (question: string): NonNullable<Outcome['park']> => {
  const park = askToRun(question);
  const id = `${PERMIT_PREFIX}${park.interruptId}`;
  return { ...park, interruptId: id, interrupt: { ...park.interrupt, id } };
};

export function openApproval(node: WorkflowNode, id: string = randomUUID()): NonNullable<Outcome['park']> {
  const c = cfg<{ message: string; output?: string }>(node);
  const allowed: InterruptAnswer[] = c.output ? ['approve', 'reject', 'answer'] : ['approve', 'reject'];
  const interrupt: Interrupt = { id, question: c.message, allowed, timeoutMs: node.timeoutMs ?? null, timeoutDecision: null };
  return { interruptId: id, interrupt, dueAt: interrupt.timeoutMs === null ? null : Date.now() + interrupt.timeoutMs };
}

// What a decision does at its approval: where the run goes, and the note it keeps.
export function decide(node: WorkflowNode, decision: InterruptDecision, interruptId = ''): Outcome {
  const output = cfg<{ output?: string }>(node).output;
  const approved = decision.kind !== 'reject';
  if (interruptId.startsWith(PERMIT_PREFIX)) return approved ? { port: null, requeue: 'permitted' } : { port: 'rejected' };
  if (node.type === 'tool.mcp' || node.type === 'service.action' || node.type === 'file.write') return approved ? { port: null, requeue: 'approved' } : { port: 'rejected' };
  return { port: approved ? 'approved' : 'rejected', ...(output ? { writes: { [output]: decision.value ?? null } } : {}) };
}
