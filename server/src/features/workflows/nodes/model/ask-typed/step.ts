import { NO_DECISIONS_MODEL } from '../../../engine/decide-step.ts';
import { cfg, costOf, type NodeContext, type Outcome, type StepExecutor } from '../../../engine/steps.ts';
import { QUESTION, questionOf, verdictOf, type AskTypedConfig } from './decide.ts';

async function run(ctx: NodeContext): Promise<Outcome> {
  const c = cfg<AskTypedConfig>(ctx.node);
  const decide = ctx.bindings.decide;
  if (!decide) throw new Error(`${ctx.node.id}: ${NO_DECISIONS_MODEL}`);
  const state = typeof c.state === 'object' && c.state !== null && 'src' in c.state ? ctx.evaluate(c.state as { lang: string; src: string }) : c.state;
  if (state === undefined || state === null || state === '') throw new Error(`${ctx.node.id}: the state to ask about is empty; check the run input has what it reads.`);
  const answer = (await decide.ask({ ...ctx.request, state, questions: questionOf(c) }))[QUESTION];
  if (!answer) throw new Error(`${ctx.node.id}: the decisions model sent no answer.`);
  const { port, value } = verdictOf(c, answer, c.threshold ?? decide.threshold);
  const out: Outcome = { port, writes: { [c.output]: value } };
  return { ...out, costUsd: costOf(out) };
}

export const step: StepExecutor = { idempotent: true, step: 'model', run };
