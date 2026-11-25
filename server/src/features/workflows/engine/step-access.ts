import type { DynamicBindings } from './dynamic-port.ts';
import type { FlowBindings } from './flow-port.ts';
import type { NodeContext } from './steps.ts';

export type Expr = { lang: string; src: string };

export function flowOf(ctx: NodeContext): FlowBindings {
  if (!ctx.bindings.flow) throw new Error(`${ctx.node.id}: this host has no knowledge, memory or sub-workflow access.`);
  return ctx.bindings.flow;
}

// Knowledge and memory are the person's own: a client workflow never reads them, only a client bundle's own pack.
export function personal(ctx: NodeContext): FlowBindings {
  if (ctx.run.scope.kind !== 'personal' && !ctx.bindings.flow?.bundled) throw new Error(`${ctx.node.id}: knowledge and memory belong to the person, so only a personal workflow may use them.`);
  return flowOf(ctx);
}

export function dynamicOf(ctx: NodeContext): DynamicBindings {
  if (!ctx.bindings.dynamic) throw new Error(`${ctx.node.id}: this host cannot run steps that fan out, route by a model or wait for an event.`);
  return ctx.bindings.dynamic;
}

export function text(ctx: NodeContext, expr: Expr | string, what: string): string {
  const v = typeof expr === 'string' ? expr : ctx.evaluate(expr);
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${ctx.node.id}: ${what} must evaluate to text${typeof expr === 'string' ? '' : `, but ${expr.src} gave ${v === undefined || v === null ? 'nothing' : typeof v === 'string' ? 'an empty text' : typeof v}; check the run input has that field`}.`);
  return v;
}
