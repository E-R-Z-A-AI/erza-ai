import type { GuardCheck } from '../../../../../contracts/workflow-agent.ts';
import type { Expression } from '../../../../../contracts/workflows.ts';
import type { StepExecutor } from '../engine/steps.ts';
import { modelChecker } from './model-checker.ts';
import { evaluateGuard } from './guard-engine.ts';

export interface GuardStepConfig extends GuardCheck { value: Expression; action: 'check' | 'sanitize'; output?: string; reason?: string }

// Checks any text in state: "pass" goes on with the text (masked when sanitizing), "fail" carries the reason.
export const GUARD_STEP: StepExecutor = {
  idempotent: true,
  run: async (ctx) => {
    const c = (ctx.node.config ?? {}) as GuardStepConfig;
    const settings = ctx.bindings.guard;
    if (!settings) throw new Error(`${ctx.node.id}: guards are not available here.`);
    const value = ctx.evaluate(c.value);
    const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
    const result = await evaluateGuard(c, text, { ...settings, check: modelChecker(ctx.bindings, ctx.request) });
    ctx.request.emit({ kind: 'guard', nodeId: ctx.node.id, guardId: ctx.node.id, on: 'check', outcome: result.passed ? (result.sanitized ? 'sanitized' : 'passed') : 'failed', reason: result.reason, costUsd: result.costUsd });
    if (!result.passed) return { port: 'fail', costUsd: result.costUsd, ...(c.reason ? { writes: { [c.reason]: result.reason } } : {}) };
    return { port: 'pass', costUsd: result.costUsd, ...(c.output ? { writes: { [c.output]: result.text } } : {}) };
  },
};
