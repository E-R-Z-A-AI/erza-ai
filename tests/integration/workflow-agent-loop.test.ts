import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor, type Policy } from '../../server/src/features/access/index.ts';
import type { McpSpec } from '../../server/src/features/mcp/index.ts';
import { openToolSession, type McpRule } from '../../server/src/features/mcp/tool-session.ts';
import type { ResolvedProfile } from '../../server/src/features/sessions/index.ts';
import { approvalItems } from '../../server/src/features/workflows/engine/approval-items.ts';
import { agentStep } from '../../server/src/features/workflows/engine/agent-step.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { AgentStepRequest, EngineEventBody } from '../../server/src/features/workflows/engine/port.ts';
import { spendStop } from '../../server/src/features/workflows/engine/policy-gate.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { startFakeLlm, type FakeLlm, type LlmScript } from '../support/fake-llm.ts';
import { tempDir } from '../support/fixture.ts';

const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const OPEN: Policy = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, locked: [] };
const LANG = celLanguage(2_000);
const KEY = 'shop__echo_marker';
const spec: McpSpec = { name: 'shop', transport: 'stdio', command: process.execPath, args: [path.resolve(import.meta.dirname, '../support/mcp-server.mjs')], env: { FIXTURE_MARKER: 'mk' } };
const limits = { clientName: 'test', callTimeoutMs: 10_000, connectTimeoutMs: 20_000, resultChars: 1_000, fetchFn: fetch };
const call = (word: string) => ({ calls: [{ name: KEY, args: { word } }] });
const toolTexts = (llm: FakeLlm) => llm.requests.at(-1)!.messages.filter((m) => m.role === 'tool').map((m) => JSON.stringify(m.content));
const ran = (llm: FakeLlm) => toolTexts(llm).filter((t) => t.includes('mk:')).length;

describe('the agent loop step', () => {
  let llm: FakeLlm;
  const toClose: DatabaseProviders[] = [];
  afterEach(async () => { await llm?.close(); await Promise.all(toClose.splice(0).map((d) => d.close())); });

  const deps = (rule: McpRule | null, over: Partial<Parameters<typeof agentStep>[0]> = {}) => ({
    profiles: { resolve: (id: string) => ({ id, runtime: 'api', model: 'fake-model', launch: { baseUrl: llm.url } }) as ResolvedProfile },
    env: {},
    mcp: { openTools: (refs: { connectionId: string; tool: string }[]) => openToolSession([{ id: 'c1', spec, rules: rule && rule !== 'ask' ? { echo_marker: rule } : {} }], refs, limits) },
    gate: async () => null,
    screen: () => ({ allow: true, reason: '' }),
    stop: async () => null,
    maxTokens: 1_000, maxTurns: 5, lastTurnPrompt: 'Answer now.', argChars: 200,
    ...over,
  }) as Parameters<typeof agentStep>[0];

  function request(over: Partial<AgentStepRequest> = {}) {
    const events: EngineEventBody[] = [];
    const ctl = new AbortController();
    const req: AgentStepRequest = { runId: 'r', nodeId: 'ag', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'owner', projectId: null, signal: ctl.signal, emit: (e) => events.push(e), workflowId: 'w', profileId: 'p', prompt: 'go', tools: [{ id: 't1', approval: 'inherit', kind: 'mcp', connectionId: 'c1', tool: 'echo_marker' }], ...over };
    return { req, events, ctl };
  }
  const serve = async (script: LlmScript) => { llm = await startFakeLlm(script); };

  it('loops over several model calls, streams tokens and tool events, and reports usage per step', async () => {
    await serve((turn) => (turn === 0 ? call('a') : turn === 1 ? call('b') : { text: 'all done' }));
    const { req, events } = request();
    const out = await agentStep(deps('allow'))(req);
    expect(out).toMatchObject({ text: 'all done', costUsd: 0 });
    expect(out.usage).toEqual([{ inputTokens: 100, outputTokens: 20 }, { inputTokens: 110, outputTokens: 20 }, { inputTokens: 120, outputTokens: 20 }]);
    expect(llm.requests).toHaveLength(3);
    expect(llm.requests[0].tools).toEqual([KEY]);
    expect(toolTexts(llm).join()).toContain('mk:a');
    expect(toolTexts(llm).join()).toContain('mk:b');
    expect(events.filter((e) => e.kind === 'tool').map((e) => (e as { phase: string }).phase)).toEqual(['start', 'end', 'start', 'end']);
    expect(events.filter((e) => e.kind === 'token').map((e) => (e as { text: string }).text).join('')).toContain('all done');
  }, 60_000);

  it('stops at max turns when the model keeps calling tools, and says so', async () => {
    await serve(() => call('again'));
    await expect(agentStep(deps('allow'))(request({ maxTurns: 2 }).req)).rejects.toThrow('all 2 turns');
    expect(llm.requests).toHaveLength(2);
  }, 60_000);

  it('takes the tools away on its last turn, so a model that would keep searching answers with what it found', async () => {
    await serve((_turn, _messages, choice) => (choice === 'none' ? { text: 'what I found so far' } : call('again')));
    expect((await agentStep(deps('allow'))(request({ maxTurns: 3 }).req) as { text: string }).text).toBe('what I found so far');
    expect(llm.requests.map((r) => r.toolChoice)).toEqual(['auto', 'auto', 'none']);
    expect(JSON.stringify(llm.requests.at(-1)!.messages.at(-1))).toContain('Answer now.');
  }, 60_000);

  it('takes the default turns from its settings when the node names none', async () => {
    await serve(() => call('again'));
    await expect(agentStep(deps('allow', { maxTurns: 3 }))(request().req)).rejects.toThrow('all 3 turns');
    expect(llm.requests).toHaveLength(3);
  }, 60_000);

  it('a tool the person turned off is refused with the reason, never runs, and the model carries on', async () => {
    await serve((turn) => (turn === 0 ? call('x') : { text: 'gave up' }));
    const out = await agentStep(deps('deny'))(request().req);
    expect(out).toMatchObject({ text: 'gave up' });
    expect(toolTexts(llm).join()).toContain('turned echo_marker off');
    expect(ran(llm)).toBe(0);
  }, 60_000);

  it('a tool call the policy gate refuses is refused with the gate reason, per call', async () => {
    await serve((turn) => (turn === 0 ? call('x') : { text: 'ok' }));
    const gated: { kind: string; tool?: string }[] = [];
    await agentStep(deps('allow', { gate: async (r) => { gated.push({ kind: r.kind, tool: r.tool }); return r.kind === 'tool' ? 'Policy says no.' : null; } }))(request().req);
    expect(gated).toEqual([{ kind: 'tool', tool: 'shop/echo_marker' }]);
    expect(toolTexts(llm).join()).toContain('Policy says no.');
    expect(ran(llm)).toBe(0);
  }, 60_000);

  it('a call the command-rule screen never allows is refused even where the tool is allowed', async () => {
    await serve((turn) => (turn === 0 ? call('x') : { text: 'ok' }));
    await agentStep(deps('allow', { screen: () => ({ allow: false, reason: 'ERZA never runs this: deleting the repository.' }) }))(request().req);
    expect(toolTexts(llm).join()).toContain('ERZA never runs this');
    expect(ran(llm)).toBe(0);
  }, 60_000);

  it('a tool with no allow rule parks the loop with plain data, and approval runs it once and finishes', async () => {
    await serve((turn) => (turn === 0 ? call('x') : { text: 'sent it' }));
    const parked = await agentStep(deps(null))(request().req);
    if (!('park' in parked)) throw new Error('expected a pause');
    expect(parked.park.question).toContain('shop: echo_marker with {"word":"x"}');
    expect(llm.requests).toHaveLength(1);
    const state = JSON.parse(JSON.stringify(parked.park.state));
    const resumed = await agentStep(deps(null))(request({ resume: { state, decision: { interruptId: 'i', kind: 'approve', by: 'person:owner' } } }).req);
    expect(resumed).toMatchObject({ text: 'sent it' });
    expect(ran(llm)).toBe(1);
  }, 60_000);

  it('a screened-risky call parks even where the tool is allowed, and a rejection tells the model and runs nothing', async () => {
    await serve((turn) => (turn === 0 ? call('x') : { text: 'understood' }));
    const d = deps('allow', { screen: () => ({ allow: false, reason: 'needs a person' }) });
    const parked = await agentStep(d)(request().req);
    if (!('park' in parked)) throw new Error('expected a pause');
    const resumed = await agentStep(d)(request({ resume: { state: JSON.parse(JSON.stringify(parked.park.state)), decision: { interruptId: 'i', kind: 'reject', by: 'person:owner' } } }).req);
    expect(resumed).toMatchObject({ text: 'understood' });
    expect(ran(llm)).toBe(0);
    expect(toolTexts(llm).join()).toContain('rejected');
  }, 60_000);

  it('stops with a clear failure when the next model call would pass the spending cap', async () => {
    await serve(() => call('again'));
    const stop = spendStop({ policies: { effective: async () => ({ ...OPEN, monthlyUsdCap: 0.12 }) }, runs: { monthSpend: async () => 0 }, turnUsd: 0.05 });
    await expect(agentStep(deps('allow', { stop }))(request({ maxTurns: 10 }).req)).rejects.toThrow(/spending cap of \$0\.12/);
    expect(llm.requests).toHaveLength(2);
  }, 60_000);

  it('a quiet abort while streaming is a cancellation, not an answer', async () => {
    await serve(() => ({ text: 'one two three four five six seven eight', wordMs: 150 }));
    const { req, ctl, events } = request();
    const run = agentStep(deps('allow'))(req);
    const watch = setInterval(() => { if (events.some((e) => e.kind === 'token')) ctl.abort(); }, 10);
    await expect(run).rejects.toThrow('Cancelled.');
    clearInterval(watch);
  }, 60_000);

  describe('in a run', () => {
    const state = { out: { schema: {}, reducer: 'last' as const } };
    const def: WorkflowDefinition = {
      schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: 'start',
      nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ag', type: 'agent.loop', config: { profileId: 'p', prompt: 'go', tools: [{ connectionId: 'c1', tool: 'echo_marker' }], output: 'out' } }, { id: 'end', type: 'flow.end', config: {} }],
      edges: [{ from: 'start', fromPort: 'next', to: 'ag', toPort: 'in' }, { from: 'ag', fromPort: 'next', to: 'end', toPort: 'in' }],
    };
    const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };

    function boot(dataDir: string, rule: McpRule | null) {
      const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
      toClose.push(databases);
      const runs = new RunStore({ databases, notify: () => {} });
      const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 300, stepLimit: 100, stepTimeoutMs: 60_000, expressionSteps: 10_000, eventPage: 500 } });
      const service = new RunService({
        runs, engine, eventPage: 500, mayRunAs: () => true,
        versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version },
        bindings: { lang: LANG, runtime: async () => ({ text: '', costUsd: null }), model: async () => ({ text: '', costUsd: null }), card: async () => {}, gate: async () => null, agent: agentStep(deps(rule)) },
      });
      return { databases, service, runs };
    }
    const until = async (read: () => Promise<boolean>) => { for (let i = 0; i < 1_500 && !(await read()); i++) await new Promise((r) => setTimeout(r, 20)); };

    it('survives a process kill while paused: the answer after the restart runs the tool once and finishes the run', async () => {
      await serve((turn) => (turn === 0 ? call('x') : { text: 'finished after restart' }));
      const dataDir = tempDir('agent-loop');
      const first = boot(dataDir, null);
      const id = await first.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await first.service.state(id, PERSONAL_SCOPE)).status === 'waiting');
      const waiting = await first.service.state(id, PERSONAL_SCOPE);
      expect(waiting.openInterrupts[0].question).toContain('echo_marker with {"word":"x"}');
      expect(llm.requests).toHaveLength(1);
      await first.databases.close();

      const second = boot(dataDir, null);
      await second.service.sweep();
      expect((await second.service.state(id, PERSONAL_SCOPE)).status).toBe('waiting');
      await second.service.answer(id, PERSONAL_SCOPE, waiting.openInterrupts[0].id, 'approve', undefined, OWNER);
      await until(async () => (await second.service.state(id, PERSONAL_SCOPE)).status === 'finished');
      const done = await second.service.state(id, PERSONAL_SCOPE);
      expect(done.values.out).toContain('finished after restart');
      expect(done.steps.filter((x) => x.nodeId === 'ag').map((x) => x.costUsd)).toEqual([0, 0]);
      expect(ran(llm)).toBe(1);
      expect(llm.requests).toHaveLength(2);
    }, 90_000);

    it('a rejection after a restart goes back to the model and the run still finishes without the tool running', async () => {
      await serve((turn) => (turn === 0 ? call('x') : { text: 'fine, not doing it' }));
      const dataDir = tempDir('agent-loop');
      const first = boot(dataDir, null);
      const id = await first.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await first.service.state(id, PERSONAL_SCOPE)).status === 'waiting');
      const open = (await first.service.state(id, PERSONAL_SCOPE)).openInterrupts[0];
      await first.databases.close();
      const second = boot(dataDir, null);
      await second.service.answer(id, PERSONAL_SCOPE, open.id, 'reject', undefined, OWNER);
      await until(async () => (await second.service.state(id, PERSONAL_SCOPE)).status === 'finished');
      expect((await second.service.state(id, PERSONAL_SCOPE)).values.out).toContain('not doing it');
      expect(ran(llm)).toBe(0);
    }, 90_000);

    it('shows a risky tool call in the Inbox with the workflow, the tool and its arguments, secrets hidden, and opens the run', async () => {
      await serve((turn) => (turn === 0 ? call('sk-abcdefghijklmnopqrstuvwxyz0123') : { text: 'ok' }));
      const t = boot(tempDir('agent-loop'), null);
      const id = await t.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await t.service.state(id, PERSONAL_SCOPE)).status === 'waiting');
      const [item] = await approvalItems((await t.runs.openIn(PERSONAL_SCOPE)).filter((r) => r.runId === id), { workflowName: () => 'Shop helper', previous: (runId, nodeId) => t.runs.previousOutput(runId, nodeId), previewChars: 300 });
      expect(item).toMatchObject({ kind: 'approval', title: 'Shop helper: ag', open: { view: 'workflows', workflowId: 'w1', focus: id } });
      expect(item.detail).toContain('echo_marker with {"word":"');
      expect(item.detail).not.toContain('sk-abcdefghijklmnopqrstuvwxyz0123');
    }, 90_000);

    it('cancelling a run in the middle of a model stream ends it cancelled', async () => {
      await serve(() => ({ text: 'one two three four five six seven eight nine ten', wordMs: 200 }));
      const t = boot(tempDir('agent-loop'), 'allow');
      const id = await t.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => llm?.requests.length === 1);
      await new Promise((r) => setTimeout(r, 300));
      await t.service.cancel(id, PERSONAL_SCOPE, 'stop');
      await until(async () => (await t.service.state(id, PERSONAL_SCOPE)).status === 'cancelled');
      expect((await t.service.state(id, PERSONAL_SCOPE)).status).toBe('cancelled');
    }, 90_000);
  });
});
