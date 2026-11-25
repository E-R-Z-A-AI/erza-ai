import { randomUUID } from 'node:crypto';
import { agentConfig } from '../../../../../contracts/workflow-agent.ts';
import type { Interrupt, StepEmitted } from '../engine/port.ts';
import { isProviderFailure, statusMatcher, withFallback } from './fallback.ts';
import { withContext, type StepExecutor } from '../engine/steps.ts';

const tokensOf = (usage: { inputTokens: number; outputTokens: number }[]) => ({ inputTokens: usage.reduce((a, u) => a + u.inputTokens, 0), outputTokens: usage.reduce((a, u) => a + u.outputTokens, 0) });

export const AGENT_LOOP_STEP: StepExecutor = {
  idempotent: false, step: 'agent',
  run: async (ctx) => {
    const c = agentConfig(ctx.node.config);
    if (!ctx.bindings.agent) throw new Error('Agent steps are not available here.');
    const agent = ctx.bindings.agent;
    const policy = ctx.bindings.modelPolicy;
    const statuses = statusMatcher(policy?.fallbackStatus ?? '');
    let toolStarted = false;
    const emit = (e: StepEmitted) => { if (e.kind === 'tool' && e.phase === 'start') toolStarted = true; ctx.request.emit(e); };
    // Another model is tried only before any tool of this attempt started, so a retry never repeats a send.
    const { result: out } = await withFallback({
      profileIds: [c.profileId, ...(policy ? c.fallbackProfileIds ?? [] : [])], max: policy?.fallbackMax ?? 1, req: ctx.request, gate: ctx.bindings.gate, reasonChars: policy?.reasonChars ?? 0,
      isProviderFailure: (e) => !toolStarted && isProviderFailure(e, ctx.request.signal, statuses),
      run: (profileId) => agent({
        ...ctx.request, emit, workflowId: ctx.run.workflowId, profileId, prompt: withContext(c.prompt, ctx), tools: c.tools, ...(c.limits.maxTurns ? { maxTurns: c.limits.maxTurns } : {}),
        settings: { knowledge: c.knowledge, memory: c.memory, guards: c.guards, ...(c.readDocuments === false ? { readDocuments: false } : {}), ...(c.format ? { answer: c.format } : {}), ...(c.unsure ? { unsure: true } : {}), ...(c.limits.maxUsd ? { maxUsd: c.limits.maxUsd } : {}), defaultApproval: c.authority.defaultApproval, remember: c.authority.remember },
        ...(ctx.resume ? { resume: ctx.resume } : {}),
      }),
    });
    if (!('park' in out)) {
      const unsure = c.unsure ? out.unsure : undefined;
      const writes = { [c.output]: 'value' in out ? out.value : out.text, ...(c.reason ? { [c.reason]: unsure ?? '' } : {}) };
      return { port: unsure && ctx.graph.edges(ctx.node.id, 'unsure').length ? 'unsure' : 'next', writes, costUsd: out.costUsd, tokens: tokensOf(out.usage), ...(unsure ? { unsure } : {}) };
    }
    const id = randomUUID();
    const interrupt: Interrupt = { id, question: out.park.question, allowed: ['approve', 'reject'], timeoutMs: null, timeoutDecision: null, risk: out.park.risk ?? 'Lets the agent run the tool calls it asked for.', ...(out.park.remember ? { remember: out.park.remember } : {}) };
    return { port: null, costUsd: out.costUsd, tokens: tokensOf(out.usage), park: { interruptId: id, interrupt, dueAt: null, state: out.park.state } };
  },
};
