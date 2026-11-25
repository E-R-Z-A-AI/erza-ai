import { jsonSchema, stepCountIs, streamText, tool, type ModelMessage, type ToolSet } from 'ai';
import { applyGuards, modelChecker } from '../agent/agent-guards.ts';
import { authorize, grantable } from '../agent/authority.ts';
import { openAgentTools, type AgentToolHandle, type ToolDeps } from '../agent/tools/index.ts';
import { answerOutput, readAnswer, withSchema } from '../agent/structured.ts';
import { UNSURE_TOOL } from '../agent/tools/unsure.ts';
import { windowed } from '../agent/window.ts';
import { languageModel, type Egress } from './model-provider.ts';
import type { GrantStore } from './grant-store.ts';
import type { AgentApproval, AgentState, AgentStepRequest, AgentUsage, GuardSettings, RuntimeBindings, StepRequest } from './port.ts';
import { callCost, type CostDeps } from './step-cost.ts';
import type { spendStop } from './policy-gate.ts';

export interface AgentStepDeps extends CostDeps, Pick<ToolDeps, 'mcp' | 'screen'>, Partial<Omit<ToolDeps, 'mcp' | 'screen'>> {
  gate: RuntimeBindings['gate'];
  egress?: (req: StepRequest) => Promise<Egress>;
  threeWay?: RuntimeBindings['threeWay'];
  taint?: RuntimeBindings['taint'];
  stop: ReturnType<typeof spendStop>;
  maxTokens: number;
  maxTurns: number;
  lastTurnPrompt: string;
  repairPrompt?: string;
  argChars: number;
  // The step's own limit when its node sets none; 0 or unset: none.
  maxUsd?: number;
  model?: RuntimeBindings['model'];
  guard?: GuardSettings;
  // Picks the profile of a node whose executor is auto, among the profiles the node already lists.
  routeProfile?: (req: AgentStepRequest) => Promise<string>;
  grants?: Pick<GrantStore, 'active' | 'grant'>;
  rememberMaxHours?: number;
}

const clip = (v: unknown, limit: number) => { const s = JSON.stringify(v ?? {}); return s.length > limit ? `${s.slice(0, limit)}...` : s; };
// What the agent said when it called report_unsure, read from the conversation so a run that paused and went on still has it.
const reasonOf = (input: unknown) => String((input as { reason?: unknown } | null)?.reason ?? '').trim();
const unsureReasons = (messages: ModelMessage[]): string[] => messages.flatMap((m) => (m.role === 'assistant' && Array.isArray(m.content) ? m.content : [])).flatMap((p) => (p.type === 'tool-call' && p.toolName === UNSURE_TOOL ? [reasonOf(p.input)] : []));
const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

const sdkTools = (tools: AgentToolHandle[], signal: AbortSignal): ToolSet => Object.fromEntries(tools.map((t) => [t.key, tool({
  description: t.description, inputSchema: jsonSchema(t.inputSchema), execute: (args, options) => t.call(args, options.abortSignal ?? signal),
})]));

// A tool loop in this process: the model calls the tools the step offers until it answers. A tool that needs a person pauses the loop, and its messages are returned as plain data to resume from.
export function agentStep(d: AgentStepDeps): NonNullable<RuntimeBindings['agent']> {
  return async (req) => {
    const profileId = req.executor?.mode === 'auto' && d.routeProfile ? await d.routeProfile(req) : req.profileId;
    const model = await languageModel(d, profileId, await d.egress?.(req));
    const settings = req.settings ?? {};
    const guards = settings.guards ?? [];
    if (guards.length && (!d.guard || !d.model)) throw new Error('Guards are not available here.');
    const guardDeps = () => ({ ...d.guard!, check: modelChecker({ gate: d.gate, model: d.model! }, req) });
    const emit = (e: Parameters<typeof req.emit>[0]) => req.emit(e);
    const opened = await openAgentTools(req, { ...d, outputChars: d.outputChars ?? Number.MAX_SAFE_INTEGER });
    try {
      const handles = new Map(opened.handles.map((t) => [t.key, t]));
      const before = req.resume?.state.turns ?? 0;
      const carried = req.resume ? (req.resume.state.spentUsd ?? null) : 0;
      const turnLimit = req.maxTurns ?? d.maxTurns;
      const left = turnLimit - before;
      if (left < 1) throw new Error(`The agent used all ${turnLimit} turns without finishing.`);
      let guardCost: number | null = 0;

      let prompt = req.prompt;
      if (!req.resume && guards.some((g) => g.on === 'input')) {
        const checked = await applyGuards({ on: 'input', text: prompt, guards, deps: guardDeps(), nodeId: req.nodeId, emit });
        prompt = checked.text;
        guardCost = sum(guardCost, checked.costUsd);
      }
      const schema = settings.answer?.kind === 'structured' ? settings.answer.schema : null;
      if (schema && !req.resume) prompt = withSchema(prompt, schema);

      if (req.resume && settings.remember && d.grants && req.resume.decision.kind === 'approve' && (req.resume.decision.value as { remember?: boolean } | undefined)?.remember === true) {
        const hours = Math.min(settings.remember.ttlHours, d.rememberMaxHours ?? settings.remember.ttlHours);
        for (const key of await grantable(handles, req.resume.state.pending.map((p) => p.grantKey), req, d.gate)) await d.grants.grant({ workflowId: req.workflowId, toolKey: key, by: req.resume.decision.by, hours });
      }

      const base: ModelMessage[] = req.resume
        ? [...(req.resume.state.messages as ModelMessage[]), {
          role: 'tool',
          content: req.resume.state.pending.map((p) => ({
            type: 'tool-approval-response' as const, approvalId: p.approvalId, approved: req.resume!.decision.kind !== 'reject',
            ...(req.resume!.decision.kind === 'reject' ? { reason: 'The person rejected this call.' } : {}),
          })),
        }]
        : [{ role: 'user', content: prompt }];
      let stopped: string | null = null;
      const usage: AgentUsage[] = [];
      const approvals: AgentApproval[] = [];
      const said: string[] = [];
      const limitUsd = settings.maxUsd ?? (d.maxUsd || undefined);
      const priced = (list: { inputTokens?: number; outputTokens?: number }[]) => list.reduce<number | null>((total, u) => { const c = callCost(d, profileId, u.inputTokens ?? 0, u.outputTokens ?? 0); return c === null || total === null ? null : total + c; }, 0);
      const result = streamText({
        model, tools: sdkTools(opened.handles, req.signal), messages: base, maxOutputTokens: d.maxTokens, abortSignal: req.signal, ...(schema ? { output: answerOutput() } : {}),
        // The last turn it may take has no tools, so the agent answers with what it found instead of failing mid-search.
        prepareStep: ({ stepNumber, messages }) => {
          const kept = windowed(messages, settings.memory?.conversationWindow);
          return stepNumber >= left - 1 ? { toolChoice: 'none' as const, messages: [...kept, { role: 'user' as const, content: d.lastTurnPrompt }] } : { messages: kept };
        },
        stopWhen: [stepCountIs(left), async ({ steps }) => {
          const spent = sum(sum(carried, priced(steps.map((s) => s.usage))), guardCost);
          stopped = await d.stop({ scope: req.scope, projectId: req.projectId, turns: before + steps.length, ...(limitUsd ? { limitUsd, spentUsd: spent } : {}) });
          return stopped !== null;
        }],
        toolApproval: async ({ toolCall }) => {
          const handle = handles.get(toolCall.toolName);
          if (!handle) return { type: 'denied', reason: `There is no tool "${toolCall.toolName}" here.` };
          const decision = await authorize(handle, toolCall.input, req, d);
          return typeof decision === 'string' ? decision : { type: 'denied', reason: decision.reason };
        },
        onStepFinish: (step) => {
          usage.push({ inputTokens: step.usage.inputTokens ?? 0, outputTokens: step.usage.outputTokens ?? 0 });
          for (const c of step.toolCalls) if (c.toolName === UNSURE_TOOL) said.push(reasonOf(c.input));
        },
        onError: () => {},
      });
      const outOfTurns = () => new Error(stopped ?? `The agent used all ${turnLimit} turns without finishing.`);
      try {
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta') { req.emit({ kind: 'token', nodeId: req.nodeId, text: part.text }); }
          else if (part.type === 'tool-call') req.emit({ kind: 'tool', nodeId: req.nodeId, name: part.toolName, phase: 'start' });
          else if (part.type === 'tool-result' || part.type === 'tool-error' || part.type === 'tool-output-denied') req.emit({ kind: 'tool', nodeId: req.nodeId, name: part.toolName, phase: 'end' });
          else if (part.type === 'tool-approval-request' && !part.isAutomatic) {
            const handle = handles.get(part.toolCall.toolName)!;
            approvals.push({ approvalId: part.approvalId, connection: handle.source, tool: handle.name, args: part.toolCall.input, grantKey: handle.grantKey });
          } else if (part.type === 'error') throw part.error instanceof Error ? part.error : new Error(String(part.error));
        }
      } catch (e) {
        // A model that calls a tool anyway on its tool-free last turn has run out of turns, nothing else.
        if (/tool choice was none/i.test((e as Error).message)) throw outOfTurns();
        throw e;
      }
      if (req.signal.aborted) throw new Error('Cancelled.');
      const turns = before + usage.length;
      const segment = () => sum(priced(usage), guardCost);
      if (approvals.length) {
        const messages = [...base, ...(await result.response).messages];
        const asked = approvals.map((a) => `${a.connection}: ${a.tool} with ${clip(a.args, d.argChars)}`).join('; ');
        const costUsd = segment();
        const remember = settings.remember && d.grants ? { hours: Math.min(settings.remember.ttlHours, d.rememberMaxHours ?? settings.remember.ttlHours) } : undefined;
        return { park: { state: { messages, turns, pending: approvals, spentUsd: sum(carried, costUsd) } satisfies AgentState, risk: `Runs ${approvals.map((a) => `${a.tool} on ${a.connection}`).join('; ')}.`, question: `The agent step "${req.nodeId}" wants to call ${asked}. Approve to run ${approvals.length > 1 ? 'them' : 'it'}, or reject to tell the agent no.`, ...(remember ? { remember } : {}) }, costUsd, usage };
      }
      if ((await result.finishReason) === 'tool-calls') throw outOfTurns();
      let text = await result.text;
      const again = async (messages: ModelMessage[]) => {
        const next = streamText({ model, messages, maxOutputTokens: d.maxTokens, abortSignal: req.signal, ...(schema ? { output: answerOutput() } : {}), onError: () => {} });
        const answer = await next.text;
        const used = await next.usage;
        usage.push({ inputTokens: used.inputTokens ?? 0, outputTokens: used.outputTokens ?? 0 });
        return answer;
      };
      const response = async () => [...base, ...(await result.response).messages];
      let value: unknown;
      if (schema) {
        let read = readAnswer(schema, text);
        if (!read.ok) {
          text = await again([...(await response()), { role: 'user', content: (d.repairPrompt ?? 'Your answer does not match the required format: {reason} Answer again with only the corrected JSON.').replace('{reason}', read.detail) }]);
          read = readAnswer(schema, text);
        }
        if (!read.ok) throw new Error(`The agent's answer did not match the answer format, even after one more try. ${read.detail}`);
        value = read.value;
        text = JSON.stringify(value);
      }
      if (guards.some((g) => g.on === 'output')) {
        const checked = await applyGuards({
          on: 'output', text, guards, deps: guardDeps(), nodeId: req.nodeId, emit,
          retry: async (reason) => again([...(await response()), { role: 'user', content: d.guard!.retryPrompt.replace('{reason}', reason) }]),
        });
        text = checked.text;
        guardCost = sum(guardCost, checked.costUsd);
        if (schema) { const read = readAnswer(schema, text); if (!read.ok) throw new Error(`The answer no longer matches the answer format after the guards. ${read.detail}`); value = read.value; }
      }
      const calls = [...unsureReasons(base), ...said];
      const unsure = settings.unsure && calls.length ? calls.filter(Boolean).join(' ') || 'The agent was not sure.' : undefined;
      return { text, ...(schema ? { value } : {}), ...(unsure ? { unsure } : {}), costUsd: segment(), usage };
    } finally { await opened.close(); }
  };
}
