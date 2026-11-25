import type { Citation } from '../../../../../../contracts/workflow-chat.ts';
import { assistantSays } from '../../engine/chat-turns.ts';
import type { Expr } from '../../engine/step-access.ts';
import type { NodeContext } from '../../engine/steps.ts';

export interface ReplyConfig { message: string | Expr; history: string; citations?: Expr }

export function said(ctx: NodeContext, c: ReplyConfig) {
  const text = typeof c.message === 'string' ? c.message : ctx.evaluate(c.message);
  if (typeof text !== 'string' || !text.trim()) throw new Error(`${ctx.node.id}: the message must be text.`);
  const found = c.citations ? ctx.evaluate(c.citations) : [];
  const dynamic = ctx.bindings.dynamic;
  if (!dynamic) throw new Error(`${ctx.node.id}: this host has no chat conversations.`);
  const history = assistantSays(ctx.vars.values, c.history, ctx.run.input, text, Array.isArray(found) ? found as Citation[] : [], dynamic.limits.chatHistoryMax);
  return { text, history, limits: dynamic.limits };
}
