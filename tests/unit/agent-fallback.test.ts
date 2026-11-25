import { describe, expect, it } from 'vitest';
import { AGENT_LOOP_STEP } from '../../server/src/features/workflows/agent/agent-loop-step.ts';
import type { AgentStepRequest, StepEmitted } from '../../server/src/features/workflows/engine/port.ts';
import { agentConfig } from '../../contracts/workflow-agent.ts';

const POLICY = { repairPrompt: 'Fix: {reason}', fallbackMax: 5, fallbackStatus: '408,429,500-599', reasonChars: 200 };
const failure = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

function run(agent: (r: AgentStepRequest) => Promise<unknown>) {
  const events: StepEmitted[] = [];
  const asked: string[] = [];
  const ctx = {
    node: { id: 'work', type: 'agent.loop', config: { v: 2, profileId: 'claude', fallbackProfileIds: ['gpt'], prompt: 'go', output: 'out', tools: [{ id: 't', approval: 'inherit', kind: 'mcp', connectionId: 'c', tool: 'send' }], knowledge: [], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'risky', remember: null } } },
    run: { workflowId: 'w1', input: {} }, vars: { values: {} }, graph: { edges: () => [] },
    request: { runId: 'r1', nodeId: 'work', attempt: 1, scope: { kind: 'personal', id: 'me' }, runAs: 'me', projectId: null, signal: new AbortController().signal, emit: (e: StepEmitted) => events.push(e) },
    bindings: { modelPolicy: POLICY, gate: async () => null, agent: async (r: AgentStepRequest) => { asked.push(r.profileId); return agent(r); } },
  };
  return { out: Promise.resolve(AGENT_LOOP_STEP.run(ctx as never)), events, asked };
}

describe('agent.loop fallback', () => {
  it('reads fallbackProfileIds and leaves a saved config without them as it was', () => {
    expect(agentConfig({ v: 2, profileId: 'p', prompt: 'x', output: 'o', tools: [{ id: 't', approval: 'inherit', kind: 'mcp', connectionId: 'c', tool: 'x' }], knowledge: [], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'risky', remember: null } }).fallbackProfileIds).toBeUndefined();
  });

  it('falls back when the first model call fails before any tool ran', async () => {
    const r = run(async (req) => { if (req.profileId === 'claude') throw failure(503); return { text: 'done', costUsd: null, usage: [] }; });
    expect(await r.out).toMatchObject({ writes: { out: 'done' } });
    expect(r.asked).toEqual(['claude', 'gpt']);
    expect(r.events.filter((e) => e.kind === 'model-attempt').map((e) => (e as { ok: boolean }).ok)).toEqual([false, true]);
  });

  it('does not fall back once a tool started, so a send is never repeated on another model', async () => {
    const r = run(async (req) => { req.emit({ kind: 'tool', nodeId: 'work', name: 'send', phase: 'start' }); throw failure(503); });
    await expect(r.out).rejects.toThrow('HTTP 503');
    expect(r.asked).toEqual(['claude']);
  });
});
