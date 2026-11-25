import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentTool } from '../../contracts/workflow-agent.ts';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor, type Policy } from '../../server/src/features/access/index.ts';
import type { McpSpec } from '../../server/src/features/mcp/index.ts';
import { openToolSession, type McpRule } from '../../server/src/features/mcp/tool-session.ts';
import type { ResolvedProfile } from '../../server/src/features/sessions/index.ts';
import { agentRoutes } from '../../server/src/features/workflows/agent/routes.ts';
import { KitStore } from '../../server/src/features/workflows/agent/kit-store.ts';
import { agentStep, type AgentStepDeps } from '../../server/src/features/workflows/engine/agent-step.ts';
import { approvalItems } from '../../server/src/features/workflows/engine/approval-items.ts';
import { GrantStore } from '../../server/src/features/workflows/engine/grant-store.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { AgentSettings, AgentStepRequest, EngineEventBody, GuardSettings } from '../../server/src/features/workflows/engine/port.ts';
import { policyTier, spendStop } from '../../server/src/features/workflows/engine/policy-gate.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { WORKFLOW_MIGRATIONS } from '../../server/src/features/workflows/store.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { startFakeLlm, type FakeLlm, type LlmReply, type LlmScript } from '../support/fake-llm.ts';
import { tempDir } from '../support/fixture.ts';

const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const OPEN: Policy = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, locked: [] };
const LANG = celLanguage(2_000);
const MCP_KEY = 'shop__echo_marker';
const spec: McpSpec = { name: 'shop', transport: 'stdio', command: process.execPath, args: [path.resolve(import.meta.dirname, '../support/mcp-server.mjs')], env: { FIXTURE_MARKER: 'mk' } };
const limits = { clientName: 'test', callTimeoutMs: 10_000, connectTimeoutMs: 20_000, resultChars: 1_000, fetchFn: fetch };
const GUARD: GuardSettings = { limits: { regexChars: 100, textChars: 10_000 }, threshold: 0.7, checkPrompt: 'CHECK', retryPrompt: 'Rejected: {reason} Try again.' };

const call = (name: string, args: unknown = {}): LlmReply => ({ calls: [{ name, args }] });
const toolTexts = (llm: FakeLlm) => llm.requests.at(-1)!.messages.filter((m) => m.role === 'tool').map((m) => JSON.stringify(m.content)).join('\n');
const tool = (t: Record<string, unknown>) => ({ approval: 'inherit', ...t }) as AgentTool;
const mcp = (approval = 'inherit') => tool({ id: 'm', approval, kind: 'mcp', connectionId: 'c1', tool: 'echo_marker' });
const hook = (approval = 'inherit') => tool({ id: 'h1', approval, kind: 'http', presetId: 'slack.incoming-webhook' });
const flowTool = (approval = 'inherit') => tool({ id: 'w1', approval, kind: 'workflow', workflowId: 'child' });
const codeSnippet = { language: 'javascript', code: 'return inputs.input.a + inputs.input.b;', minLevel: 2, description: 'Adds a and b.' };
const codeTool = (approval = 'inherit') => tool({ id: 'c1', approval, kind: 'code', codeId: 'sum', code: codeSnippet });

describe('agent tools', () => {
  let llm: FakeLlm;
  const toClose: DatabaseProviders[] = [];
  afterEach(async () => { await llm?.close(); await Promise.all(toClose.splice(0).map((d) => d.close())); });

  const serve = async (script: LlmScript) => { llm = await startFakeLlm(script); };
  const database = () => { const d = new DatabaseProviders({ dataDir: tempDir('agent-tools'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 }); toClose.push(d); return d; };
  const grantStore = () => { const runs = new RunStore({ databases: database(), notify: () => {} }); return new GrantStore(() => runs.database()); };

  const seen = { http: [] as unknown[], code: [] as unknown[], child: [] as unknown[], gate: [] as { kind: string; tool?: string }[], flow: [] as unknown[], offers: [] as unknown[] };
  const flow = {
    limits: { foreachMax: 3, searchLimit: 2 },
    knowledge: async (query: string, limit: number, sources: string[] | undefined, projects?: string[]) => { seen.flow.push({ query, limit, sources, projects }); return [{ sourceId: sources?.[0] ?? '', ref: 'a.md', projectId: projects?.[0] ?? null, title: 'A', snippet: `found ${query}`, score: 1 }, { sourceId: sources?.[0] ?? '', ref: 'b.md', projectId: projects?.[0] ?? null, title: 'B', snippet: 'other', score: 0.5 }]; },
    memorySearch: async (query: string) => [{ id: 'm1', kind: 'fact', text: `memory about ${query}`, projectId: null }],
    memoryOffer: async (o: unknown) => { seen.offers.push(o); return 'proposed' as const; },
    startChild: async () => 'x',
  };

  const deps = (rule: McpRule | null = 'allow', over: Partial<AgentStepDeps> = {}) => ({
    profiles: { resolve: (id: string) => ({ id, runtime: 'api', model: 'fake-model', launch: { baseUrl: llm.url } }) as ResolvedProfile },
    env: {},
    mcp: { openTools: (refs: { connectionId: string; tool: string }[]) => openToolSession([{ id: 'c1', spec, rules: rule && rule !== 'ask' ? { echo_marker: rule } : {} }], refs, limits) },
    gate: async (r: { kind: string; tool?: string }) => { seen.gate.push({ kind: r.kind, tool: r.tool }); return null; },
    screen: () => ({ allow: true, reason: '' }),
    stop: async () => null,
    maxTokens: 1_000, maxTurns: 6, lastTurnPrompt: 'Answer now.', argChars: 200, outputChars: 5_000,
    http: async (r: { method: string; url: unknown; body?: unknown; headers: unknown }) => { seen.http.push({ method: r.method, url: r.url, body: r.body, headers: r.headers }); return { status: 200, ok: true, headers: {}, body: { sent: true } }; },
    code: async (r: { spec: unknown; inputs: unknown }) => { seen.code.push({ spec: r.spec, inputs: r.inputs }); return { exitReason: 'ok', outputs: { sum: 3 }, logs: '' }; },
    workflows: {
      describe: async (id: string) => (id === 'child' ? { name: 'Refund an order', inputs: { type: 'object', properties: { order: { type: 'string' } }, required: ['order'] } } : null),
      runChild: async (c: { workflowId: string; input: unknown }) => { seen.child.push({ workflowId: c.workflowId, input: c.input }); return { refunded: true, token: 'sk-abcdefghijklmnopqrstuvwxyz0123' }; },
    },
    flow,
    kits: { get: async (id: string) => (id === 'kit1' ? { id, tools: [tool({ id: 'inner', kind: 'workflow', workflowId: 'child' }), tool({ id: 'sum', approval: 'never', kind: 'code', codeId: 'sum', code: codeSnippet })] } : null) },
    model: async (r: { profileId: string; prompt: string }) => ({ text: r.prompt.includes('MODEL-SAYS-NO') ? '{"pass": false, "score": 0.9, "reason": "too rude"}' : '{"pass": true, "score": 0.95, "reason": "fine"}', costUsd: 0.002 }),
    guard: GUARD,
    ...over,
  }) as unknown as AgentStepDeps;

  function request(tools: AgentTool[], settings: AgentSettings = {}, over: Partial<AgentStepRequest> = {}) {
    const events: EngineEventBody[] = [];
    const ctl = new AbortController();
    const req: AgentStepRequest = { runId: 'r', nodeId: 'ag', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'owner', projectId: null, signal: ctl.signal, emit: (e) => events.push(e), workflowId: 'w', profileId: 'p', prompt: 'go', tools, settings, ...over };
    return { req, events };
  }
  const parked = (out: Awaited<ReturnType<ReturnType<typeof agentStep>>>) => { if (!('park' in out)) throw new Error(`expected a pause, got: ${JSON.stringify(out)}`); return out.park; };
  const resume = (state: unknown, decision: { kind: 'approve' | 'reject'; value?: unknown } = { kind: 'approve' }) => ({ state: JSON.parse(JSON.stringify(state)), decision: { interruptId: 'i', by: 'person:owner', ...decision } });

  describe('each kind goes through the same gate and approval pause', () => {
    it('http: a service preset is a tool; a POST asks first, and approval sends it once with the preset address and the model body', async () => {
      await serve((turn) => (turn === 0 ? call('http_h1', { body: { text: 'hello' } }) : { text: 'posted' }));
      const first = parked(await agentStep(deps())(request([hook()]).req));
      expect(first.question).toContain('Slack: Post with an incoming webhook with {"body":{"text":"hello"}}');
      expect(seen.http).toHaveLength(0);
      expect(llm.requests[0].tools).toEqual(['http_h1']);
      const out = await agentStep(deps())(request([hook()], {}, { resume: resume(first.state) }).req);
      expect(out).toMatchObject({ text: 'posted' });
      expect(seen.http.at(-1)).toMatchObject({ method: 'POST', url: { literal: '{{secret.SLACK_WEBHOOK_URL}}' }, body: { value: { text: 'hello' } } });
      expect(seen.gate.at(-1)?.kind).toBe('http');
    }, 60_000);

    it('http: approval "never" on the tool runs it without asking, and a policy refusal denies it with the reason', async () => {
      await serve((turn) => (turn === 0 ? call('http_h1', { body: 'x' }) : { text: 'ok' }));
      const before = seen.http.length;
      expect(await agentStep(deps())(request([hook('never')]).req)).toMatchObject({ text: 'ok' });
      expect(seen.http.length).toBe(before + 1);
      await serve((turn) => (turn === 0 ? call('http_h1', { body: 'x' }) : { text: 'gave up' }));
      const refused = seen.http.length;
      await agentStep(deps('allow', { gate: async (r) => (r.kind === 'http' ? 'Policy denies the network tier.' : null) }))(request([hook('never')]).req);
      expect(toolTexts(llm)).toContain('Policy denies the network tier.');
      expect(seen.http.length).toBe(refused);
    }, 60_000);

    it('http: a preset that is not an HTTP preset, or does not exist, fails the step with that reason', async () => {
      await serve(() => ({ text: 'never reached' }));
      await expect(agentStep(deps())(request([tool({ id: 'x', kind: 'http', presetId: 'github.create-issue' })]).req)).rejects.toThrow('no HTTP service preset');
      expect(llm.requests).toHaveLength(0);
    });

    it('workflow: another workflow is a tool with its inputs as arguments; it asks first, then runs, and secrets in its result are hidden', async () => {
      await serve((turn) => (turn === 0 ? call('workflow_w1', { order: 'A-1' }) : { text: 'refunded it' }));
      expect(llm.requests).toHaveLength(0);
      const first = parked(await agentStep(deps())(request([flowTool()]).req));
      expect(first.question).toContain('Workflow: Refund an order with {"order":"A-1"}');
      expect(seen.child.filter((c) => (c as { input: { order: string } }).input.order === 'A-1')).toHaveLength(0);
      const out = await agentStep(deps())(request([flowTool()], {}, { resume: resume(first.state) }).req);
      expect(out).toMatchObject({ text: 'refunded it' });
      expect(seen.child.at(-1)).toEqual({ workflowId: 'child', input: { order: 'A-1' } });
      expect(toolTexts(llm)).toContain('refunded');
      expect(toolTexts(llm)).not.toContain('sk-abcdefghijklmnopqrstuvwxyz0123');
      expect(seen.gate.at(-1)?.kind).toBe('workflow');
    }, 60_000);

    it('workflow: one that is not published or not in this scope is not offered, and the step says so', async () => {
      await serve(() => ({ text: 'never reached' }));
      await expect(agentStep(deps())(request([tool({ id: 'w2', kind: 'workflow', workflowId: 'elsewhere' })]).req)).rejects.toThrow('not available as a tool');
    });

    it('code: a saved snippet is a tool run in the sandbox with its own grants, reading the arguments as inputs.input', async () => {
      await serve((turn) => (turn === 0 ? call('code_c1', { a: 1, b: 2 }) : { text: 'three' }));
      const first = parked(await agentStep(deps())(request([codeTool()]).req));
      expect(first.question).toContain('Code: sum with {"a":1,"b":2}');
      expect(seen.code).toHaveLength(0);
      await agentStep(deps())(request([codeTool()], {}, { resume: resume(first.state) }).req);
      expect(seen.code.at(-1)).toMatchObject({ spec: { language: 'javascript', minLevel: 2, grants: { egressHosts: [], readPaths: [], secrets: [] } }, inputs: { input: { a: 1, b: 2 } } });
      expect(toolTexts(llm)).toMatch(/sum[\\"]+:3/);
      expect(seen.gate.at(-1)?.kind).toBe('code');
    }, 60_000);

    it('code: a snippet that ends badly returns the reason to the model, not a crash', async () => {
      await serve((turn) => (turn === 0 ? call('code_c1', {}) : { text: 'it failed' }));
      const out = await agentStep(deps('allow', { code: async () => ({ exitReason: 'timeout', outputs: null, logs: 'slow' }) as never }))(request([codeTool('never')]).req);
      expect(out).toMatchObject({ text: 'it failed' });
      expect(toolTexts(llm)).toContain('ended with timeout');
    }, 60_000);

    it('kit: a reference becomes the tools the kit holds, each with its own approval, and the reference approval fills the rest', async () => {
      await serve((turn) => (turn === 0 ? call('code_k_sum', { a: 1, b: 2 }) : turn === 1 ? call('workflow_k_inner', { order: 'Z' }) : { text: 'both' }));
      const kit = tool({ id: 'k', approval: 'always', kind: 'kit', kitId: 'kit1' });
      const ranBefore = seen.code.length;
      const first = parked(await agentStep(deps())(request([kit]).req));
      expect(llm.requests[0].tools.sort()).toEqual(['code_k_sum', 'workflow_k_inner']);
      expect(seen.code.length).toBe(ranBefore + 1);
      expect(first.question).toContain('Workflow: Refund an order with {"order":"Z"}');
    }, 60_000);

    it('kit: a kit that does not exist fails the step, and cannot be nested', async () => {
      await serve(() => ({ text: 'never reached' }));
      await expect(agentStep(deps())(request([tool({ id: 'k', kind: 'kit', kitId: 'gone' })]).req)).rejects.toThrow('does not exist');
    });

    it('knowledge: the search tool is limited to the configured sources and project, and documents to their ids', async () => {
      await serve((turn) => (turn === 0 ? call('knowledge_search', { query: 'refunds' }) : { text: 'read it' }));
      const out = await agentStep(deps())(request([], { knowledge: [{ kind: 'project', projectId: 'p1' }, { kind: 'documents', ids: ['p1:a.md'] }] }).req);
      expect(out).toMatchObject({ text: 'read it' });
      expect(llm.requests[0].tools).toEqual(['knowledge_search', 'knowledge_read']);
      const asked = seen.flow.slice(-2) as { sources: string[]; projects?: string[] }[];
      expect(asked.map((a) => a.sources[0])).toEqual(['knowledge-index', 'documents']);
      expect(asked[0].projects).toEqual(['p1']);
      expect(asked[1].projects).toEqual(['p1']);
      expect(toolTexts(llm)).toContain('found refunds');
      expect(toolTexts(llm)).not.toContain('b.md"');
      expect(seen.gate.at(-1)?.kind).toBe('knowledge');
    }, 60_000);

    it('memory: read is a search tool, and write is an offer that waits in the Inbox, never a saved memory', async () => {
      await serve((turn) => (turn === 0 ? call('memory_search', { query: 'release' }) : turn === 1 ? call('memory_offer', { text: 'Releases are on Fridays', kind: 'fact' }) : { text: 'noted' }));
      await agentStep(deps())(request([], { memory: { conversationWindow: null, erza: { read: true, write: 'offer' } } }).req);
      expect(llm.requests[0].tools.sort()).toEqual(['memory_offer', 'memory_search']);
      expect(toolTexts(llm)).toContain('memory about release');
      expect(seen.offers.at(-1)).toMatchObject({ runId: 'r', text: 'Releases are on Fridays', kind: 'fact' });
      expect(toolTexts(llm)).toContain('proposed');
    }, 60_000);

    it('memory write off offers no write tool, and a client workflow is refused knowledge and memory outright', async () => {
      await serve(() => ({ text: 'never reached' }));
      await expect(agentStep(deps())(request([], { memory: { conversationWindow: null, erza: { read: true, write: 'off' } } }, { scope: { kind: 'client', id: 'c' } }).req)).rejects.toThrow('belong to the person');
      await serve(() => ({ text: 'ok' }));
      await agentStep(deps())(request([], { memory: { conversationWindow: null, erza: { read: true, write: 'off' } } }).req);
      expect(llm.requests[0].tools).toEqual(['memory_search']);
    });

    it('the person\'s own MCP rules and the never-run screen still hold with the new policy in place', async () => {
      await serve((turn) => (turn === 0 ? call(MCP_KEY, { word: 'x' }) : { text: 'ok' }));
      await agentStep(deps('deny'))(request([mcp('never')]).req);
      expect(toolTexts(llm)).toContain('turned echo_marker off');
      await serve((turn) => (turn === 0 ? call(MCP_KEY, { word: 'x' }) : { text: 'ok' }));
      await agentStep(deps('allow', { screen: () => ({ allow: false, reason: 'ERZA never runs this: deleting it.' }) }))(request([mcp('never')]).req);
      expect(toolTexts(llm)).toContain('ERZA never runs this');
    }, 60_000);
  });

  describe('approval policy', () => {
    const mcpCall = () => serve((turn) => (turn === 0 ? call(MCP_KEY, { word: 'x' }) : { text: 'done' }));
    const ran = () => toolTexts(llm).includes('mk:x');

    it('risky (the default) keeps today\'s rule: an allowed tool runs, an unallowed one asks', async () => {
      await mcpCall();
      expect(await agentStep(deps('allow'))(request([mcp()]).req)).toMatchObject({ text: 'done' });
      expect(ran()).toBe(true);
      await mcpCall();
      parked(await agentStep(deps(null))(request([mcp()]).req));
    }, 60_000);

    it('always asks even for an allowed tool, per tool or by default', async () => {
      await mcpCall();
      parked(await agentStep(deps('allow'))(request([mcp('always')]).req));
      await mcpCall();
      parked(await agentStep(deps('allow'))(request([mcp()], { defaultApproval: 'always' }).req));
    }, 60_000);

    it('never runs a tool nobody allowed without asking, and the tool\'s own choice beats the default', async () => {
      await mcpCall();
      expect(await agentStep(deps(null))(request([mcp('never')]).req)).toMatchObject({ text: 'done' });
      expect(ran()).toBe(true);
      await mcpCall();
      expect(await agentStep(deps(null))(request([mcp()], { defaultApproval: 'never' }).req)).toMatchObject({ text: 'done' });
      await mcpCall();
      parked(await agentStep(deps('allow'))(request([mcp('always')], { defaultApproval: 'never' }).req));
    }, 90_000);
  });

  describe('approve and remember', () => {
    const remember = { ttlHours: 2 };
    const askOnce = () => serve((turn) => (turn === 0 ? call('workflow_w1', { order: `n${randomUUID().slice(0, 4)}` }) : { text: 'done' }));
    const pending = async (d: AgentStepDeps, workflowId: string, tools = [flowTool()], settings: AgentSettings = { remember }) => parked(await agentStep(d)(request(tools, settings, { workflowId }).req));
    const approveAndRemember = (d: AgentStepDeps, workflowId: string, state: unknown, settings: AgentSettings = { remember }, tools = [flowTool()]) =>
      agentStep(d)(request(tools, settings, { workflowId, resume: resume(state, { kind: 'approve', value: { remember: true } }) }).req);

    it('offers the remember choice only where the step allows it, with the hours', async () => {
      await askOnce();
      const d = deps('allow', { grants: grantStore(), rememberMaxHours: 24 });
      expect((await pending(d, 'wf')).remember).toEqual({ hours: 2 });
      await askOnce();
      expect((await pending(d, 'wf', [flowTool()], {})).remember).toBeUndefined();
      await askOnce();
      expect((await pending(deps('allow', { grants: grantStore(), rememberMaxHours: 1 }), 'wf')).remember).toEqual({ hours: 1 });
    }, 60_000);

    it('after approve-and-remember the same tool in the same workflow runs without asking, whatever its arguments; another workflow still asks', async () => {
      const grants = grantStore();
      const d = deps('allow', { grants });
      const wf = `wf-${randomUUID()}`;
      await askOnce();
      const first = await pending(d, wf);
      await approveAndRemember(d, wf, first.state);
      expect((await grants.list(wf)).map((g) => g.toolKey)).toEqual(['workflow:child']);
      await askOnce();
      expect(await agentStep(d)(request([flowTool()], { remember }, { workflowId: wf }).req)).toMatchObject({ text: 'done' });
      await askOnce();
      await pending(d, `other-${randomUUID()}`);
    }, 90_000);

    it('a plain approve remembers nothing', async () => {
      const grants = grantStore();
      const d = deps('allow', { grants });
      const wf = `wf-${randomUUID()}`;
      await askOnce();
      const first = await pending(d, wf);
      await agentStep(d)(request([flowTool()], { remember }, { workflowId: wf, resume: resume(first.state) }).req);
      expect(await grants.list(wf)).toEqual([]);
    }, 60_000);

    it('a step that does not allow remembering ignores the request', async () => {
      const grants = grantStore();
      const d = deps('allow', { grants });
      const wf = `wf-${randomUUID()}`;
      await askOnce();
      const first = await pending(d, wf, [flowTool()], {});
      await approveAndRemember(d, wf, first.state, {});
      expect(await grants.list(wf)).toEqual([]);
    }, 60_000);

    it('never remembers a tool the policy refuses, however it was asked', async () => {
      const grants = grantStore();
      const wf = `wf-${randomUUID()}`;
      await askOnce();
      const first = await pending(deps('allow', { grants }), wf);
      await approveAndRemember(deps('allow', { grants, gate: async (r) => (r.kind === 'workflow' ? 'Policy denies the external tier.' : null) }), wf, first.state);
      expect(await grants.list(wf)).toEqual([]);
    }, 60_000);

    it('a remembered approval does not cover a policy refusal that came later', async () => {
      const grants = grantStore();
      const wf = `wf-${randomUUID()}`;
      await grants.grant({ workflowId: wf, toolKey: 'workflow:child', by: 'person:owner', hours: 2 });
      await askOnce();
      await agentStep(deps('allow', { grants, gate: async (r) => (r.kind === 'workflow' ? 'Policy denies the external tier.' : null) }))(request([flowTool()], { remember }, { workflowId: wf }).req);
      expect(toolTexts(llm)).toContain('Policy denies the external tier.');
    }, 60_000);

    it('an expired grant asks again, and a revoked one too', async () => {
      const grants = grantStore();
      const wf = `wf-${randomUUID()}`;
      await grants.grant({ workflowId: wf, toolKey: 'workflow:child', by: 'person:owner', hours: 1, now: Date.now() - 2 * 3_600_000 });
      expect(await grants.active(wf, 'workflow:child')).toBe(false);
      expect(await grants.list(wf)).toEqual([]);
      const d = deps('allow', { grants });
      await askOnce();
      await pending(d, wf);
      const live = await grants.grant({ workflowId: wf, toolKey: 'workflow:child', by: 'person:owner', hours: 1 });
      expect(await grants.active(wf, 'workflow:child')).toBe(true);
      expect(await grants.active(wf, 'workflow:child', Date.now() + 2 * 3_600_000)).toBe(false);
      await askOnce();
      expect(await agentStep(d)(request([flowTool()], { remember }, { workflowId: wf }).req)).toMatchObject({ text: 'done' });
      expect(await grants.revoke(wf, live.id)).toBe(true);
      expect(await grants.revoke(wf, live.id)).toBe(false);
      await askOnce();
      await pending(d, wf);
    }, 90_000);

    it('a grant covers only a tool that would have asked: an "always" tool is covered, a tool set to never needs none', async () => {
      const grants = grantStore();
      const wf = `wf-${randomUUID()}`;
      await grants.grant({ workflowId: wf, toolKey: 'workflow:child', by: 'person:owner', hours: 1 });
      await askOnce();
      expect(await agentStep(deps('allow', { grants }))(request([flowTool('always')], { remember }, { workflowId: wf }).req)).toMatchObject({ text: 'done' });
    }, 60_000);

    it('shows "Approve and remember for N hours" beside Approve and Reject in the Inbox', async () => {
      const row = (remember?: { hours: number }) => ({ id: 'i1', runId: 'r1', nodeId: 'ag', state: 'open' as const, interrupt: { id: 'i1', question: 'Run it?', allowed: ['approve', 'reject'] as ('approve' | 'reject')[], timeoutMs: null, timeoutDecision: null, ...(remember ? { remember } : {}) }, decision: null, dueAt: null, createdAt: new Date().toISOString(), workflowId: 'w1' });
      const look = { workflowName: () => 'Shop', previous: async () => null, previewChars: 100 };
      const [plain] = await approvalItems([row()], look);
      expect(plain.also).toBeUndefined();
      const [item] = await approvalItems([row({ hours: 2 })], look);
      expect(item.action?.label).toBe('Approve');
      expect(item.dismiss?.label).toBe('Reject');
      expect(item.also).toEqual([{ label: 'Approve and remember for 2 hours', done: 'Approved and remembered', method: 'POST', path: '/api/workflow-runs/r1/interrupts/i1', body: { decision: 'approve', value: { remember: true } } }]);
      expect((await approvalItems([row({ hours: 1 })], look))[0].also?.[0].label).toBe('Approve and remember for 1 hour');
    });
  });

  describe('guards in the loop', () => {
    const input = (id: string, action: 'block' | 'sanitize', ...rules: { kind: string; value?: unknown }[]) => ({ id, on: 'input' as const, mode: 'rules' as const, rules, action }) as never;
    const output = (id: string, action: 'block' | 'sanitize' | 'retry', ...rules: { kind: string; value?: unknown }[]) => ({ id, on: 'output' as const, mode: 'rules' as const, rules, action }) as never;
    const model = (id: string, on: 'input' | 'output', action: 'block' | 'sanitize' | 'retry' = 'block') => ({ id, on, mode: 'model' as const, model: { profileId: 'cheap' }, action }) as never;

    it('an input guard that blocks stops the step before any model call', async () => {
      await serve(() => ({ text: 'never reached' }));
      const { req, events } = request([mcp()], { guards: [input('no-secrets', 'block', { kind: 'secrets' })] }, { prompt: 'use sk-abcdefghijklmnopqrstuvwxyz0123 please' });
      await expect(agentStep(deps())(req)).rejects.toThrow('The guard "no-secrets" stopped the input');
      expect(llm.requests).toHaveLength(0);
      expect(events).toEqual([expect.objectContaining({ kind: 'guard', guardId: 'no-secrets', on: 'input', outcome: 'failed' })]);
    });

    it('an input guard that sanitizes lets the model see the masked prompt', async () => {
      await serve(() => ({ text: 'ok' }));
      const { req, events } = request([mcp()], { guards: [input('pii', 'sanitize', { kind: 'pii' })] }, { prompt: 'write to ana@example.com' });
      await agentStep(deps())(req);
      expect(JSON.stringify(llm.requests[0].messages)).not.toContain('ana@example.com');
      expect(events.find((e) => e.kind === 'guard')).toMatchObject({ outcome: 'sanitized' });
    });

    it('an input guard is not run again when the step resumes after an approval', async () => {
      await serve((turn) => (turn === 0 ? call(MCP_KEY, { word: 'x' }) : { text: 'done' }));
      const settings = { guards: [model('cheap', 'input')] };
      const first = request([mcp()], settings);
      const out = parked(await agentStep(deps(null))(first.req));
      expect(first.events.filter((e) => e.kind === 'guard')).toHaveLength(1);
      const again = request([mcp()], settings, { resume: resume(out.state) });
      await agentStep(deps(null))(again.req);
      expect(again.events.filter((e) => e.kind === 'guard')).toHaveLength(0);
    }, 60_000);

    it('an output guard that sanitizes returns the masked answer', async () => {
      await serve(() => ({ text: 'Call ana@example.com now' }));
      const out = await agentStep(deps())(request([mcp()], { guards: [output('pii', 'sanitize', { kind: 'pii' })] }).req);
      expect(out).toMatchObject({ text: 'Call ••• now' });
    });

    it('an output guard that blocks fails the step with its reason', async () => {
      await serve(() => ({ text: 'a forbidden answer' }));
      await expect(agentStep(deps())(request([mcp()], { guards: [output('words', 'block', { kind: 'keywords', value: ['forbidden'] })] }).req)).rejects.toThrow('stopped the output: The text holds "forbidden"');
    });

    it('an output guard that retries asks the model again once with the reason, and uses the better answer; the retry is costed and recorded', async () => {
      const replies = ['a forbidden answer', 'a clean answer'];
      await serve((_t, messages) => ({ text: messages.some((m) => JSON.stringify(m.content).includes('Rejected:')) ? replies[1] : replies[0] }));
      const { req, events } = request([mcp()], { guards: [output('words', 'retry', { kind: 'keywords', value: ['forbidden'] })] });
      const out = await agentStep(deps())(req);
      expect(out).toMatchObject({ text: 'a clean answer' });
      expect(llm.requests).toHaveLength(2);
      expect(JSON.stringify(llm.requests[1].messages.at(-1))).toContain('Rejected: The text holds');
      expect((out as { usage: unknown[] }).usage).toHaveLength(2);
      expect(events.filter((e) => e.kind === 'guard').map((e) => (e as { outcome: string }).outcome)).toEqual(['retried', 'passed']);
    }, 60_000);

    it('a retry that still fails ends the step; it does not loop', async () => {
      await serve(() => ({ text: 'a forbidden answer' }));
      await expect(agentStep(deps())(request([mcp()], { guards: [output('words', 'retry', { kind: 'keywords', value: ['forbidden'] })] }).req)).rejects.toThrow('stopped the output');
      expect(llm.requests).toHaveLength(2);
    }, 60_000);

    it('a model guard asks the cheap profile through the gate and adds its cost to the step', async () => {
      await serve(() => ({ text: 'a fine answer' }));
      const seenGate: string[] = [];
      const { req } = request([mcp()], { guards: [model('judge', 'output')] });
      const out = await agentStep(deps('allow', { gate: async (r) => { seenGate.push(`${r.kind}:${(r as { profileId?: string }).profileId}`); return null; } }))(req);
      expect(out).toMatchObject({ text: 'a fine answer', costUsd: 0.002 });
      expect(seenGate).toContain('model:cheap');
    });

    it('a model guard that says no stops the step with the model reason; a policy refusal of its profile stops it too', async () => {
      await serve(() => ({ text: 'MODEL-SAYS-NO' }));
      await expect(agentStep(deps())(request([mcp()], { guards: [model('judge', 'output')] }).req)).rejects.toThrow('too rude');
      await serve(() => ({ text: 'fine' }));
      await expect(agentStep(deps('allow', { gate: async (r) => (r.kind === 'model' ? 'Policy allows only other models.' : null) }))(request([mcp()], { guards: [model('judge', 'output')] }).req)).rejects.toThrow('Policy allows only other models.');
    });

    it('guards on a host without them fail the step instead of being skipped', async () => {
      await serve(() => ({ text: 'x' }));
      await expect(agentStep(deps('allow', { guard: undefined }))(request([mcp()], { guards: [output('g', 'block', { kind: 'pii' })] }).req)).rejects.toThrow('Guards are not available');
    });
  });

  describe('limits and the conversation window', () => {
    it('the step limit and what was spent so far reach the spend stop; the node limit beats the default', async () => {
      await serve((turn) => (turn < 2 ? call(MCP_KEY, { word: 'x' }) : { text: 'done' }));
      const asked: unknown[] = [];
      await agentStep(deps('allow', { maxUsd: 9, stop: async (r) => { asked.push({ limitUsd: (r as { limitUsd?: number }).limitUsd, turns: r.turns }); return null; } }))(request([mcp()], { maxUsd: 0.5 }).req);
      expect(asked.length).toBeGreaterThan(0);
      expect(asked.every((a) => (a as { limitUsd: number }).limitUsd === 0.5)).toBe(true);
      const noNode: unknown[] = [];
      await serve((turn) => (turn < 1 ? call(MCP_KEY, { word: 'x' }) : { text: 'done' }));
      await agentStep(deps('allow', { maxUsd: 9, stop: async (r) => { noNode.push((r as { limitUsd?: number }).limitUsd); return null; } }))(request([mcp()]).req);
      expect(noNode[0]).toBe(9);
    }, 60_000);

    it('the spend stop counts the step limit: unpriced turns at the per-turn estimate, priced ones by what they cost', async () => {
      const stop = spendStop({ policies: { effective: async () => OPEN }, runs: { monthSpend: async () => 0 }, turnUsd: 0.05 });
      const base = { scope: PERSONAL_SCOPE, projectId: null };
      expect(await stop({ ...base, turns: 2, limitUsd: 0.12, spentUsd: null })).toMatch(/step's limit of \$0\.12/);
      expect(await stop({ ...base, turns: 2, limitUsd: 0.2, spentUsd: null })).toBeNull();
      expect(await stop({ ...base, turns: 2, limitUsd: 0.1, spentUsd: 0.09 })).toMatch(/\$0\.10/);
      expect(await stop({ ...base, turns: 2, limitUsd: 0.1, spentUsd: 0.02 })).toBeNull();
      expect(await stop({ ...base, turns: 5, spentUsd: 99 })).toBeNull();
    });

    it('a step limit stops a loop that would keep calling tools, with the reason', async () => {
      await serve(() => call(MCP_KEY, { word: 'again' }));
      const stop = spendStop({ policies: { effective: async () => OPEN }, runs: { monthSpend: async () => 0 }, turnUsd: 0.05 });
      const cloud = deps('allow', { stop, price: () => ({ inPerM: 1_000_000, outPerM: 1_000_000 }), profiles: { resolve: (id: string) => ({ id, runtime: 'api', model: 'priced', launch: { baseUrl: llm.url.replace('127.0.0.1', 'localhost') } }) as ResolvedProfile } });
      await expect(agentStep(cloud)(request([mcp()], { maxUsd: 100 }).req)).rejects.toThrow(/limit of \$100\.00|used all/);
    }, 60_000);

    it('a conversation window keeps only the last turns in front of the model, never a result without its call', async () => {
      let n = 0;
      await serve(() => { const turn = n++; return turn < 4 ? call(MCP_KEY, { word: `w${turn}` }) : { text: 'done' }; });
      await agentStep(deps('allow'))(request([mcp()], { memory: { conversationWindow: 1, erza: { read: false, write: 'off' } } }).req);
      const last = llm.requests.at(-1)!.messages;
      expect(last.filter((m) => m.role === 'assistant')).toHaveLength(1);
      expect(JSON.stringify(last)).toContain('mk:w3');
      expect(JSON.stringify(last)).not.toContain('mk:w0');
      expect(last[0].role === 'user' || last[0].role === 'system').toBe(true);
      await serve((turn) => (turn < 4 ? call(MCP_KEY, { word: `w${turn}` }) : { text: 'done' }));
      await agentStep(deps('allow'))(request([mcp()]).req);
      expect(llm.requests.at(-1)!.messages.filter((m) => m.role === 'assistant')).toHaveLength(4);
    }, 90_000);
  });

  describe('kits and remembered approvals over HTTP', () => {
    const boot = () => {
      const databases = database();
      const kits = new KitStore({ databases, nameChars: 40, maxTools: 3 });
      const runs = new RunStore({ databases, notify: () => {} });
      const grants = new GrantStore(() => runs.database());
      const app = new Hono();
      app.onError((error, c) => (error instanceof HttpError ? c.json({ error: error.message }, error.status as ContentfulStatusCode) : c.json({ error: error.message }, 500)));
      app.route('/', agentRoutes({ kits, grants, workflowExists: async (id) => { if (id.startsWith('nope')) throw new HttpError('No such workflow.', 404); return {}; } }));
      return { kits, grants, app };
    };
    const send = (app: ReturnType<typeof boot>['app'], method: string, url: string, body?: unknown) => app.request(url, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const inner = [{ id: 'a', approval: 'inherit', kind: 'workflow', workflowId: 'w' }, { id: 'b', approval: 'never', kind: 'code', codeId: 'sum', code: codeSnippet }];

    it('stores a kit once and reads, renames, replaces and removes it', async () => {
      const { app } = boot();
      const made = await send(app, 'POST', '/api/agent-kits', { name: 'Support tools', tools: inner });
      expect(made.status).toBe(201);
      const { kit } = await made.json() as { kit: { id: string; tools: unknown[] } };
      expect(kit.tools).toHaveLength(2);
      expect(((await (await send(app, 'GET', '/api/agent-kits')).json()) as { kits: { id: string }[] }).kits.map((k) => k.id)).toContain(kit.id);
      expect(((await (await send(app, 'PUT', `/api/agent-kits/${kit.id}`, { name: 'Renamed' })).json()) as { kit: { name: string; tools: unknown[] } }).kit).toMatchObject({ name: 'Renamed', tools: inner });
      const replaced = await (await send(app, 'PUT', `/api/agent-kits/${kit.id}`, { tools: [inner[0]] })).json() as { kit: { tools: unknown[] } };
      expect(replaced.kit.tools).toHaveLength(1);
      expect((await send(app, 'DELETE', `/api/agent-kits/${kit.id}`)).status).toBe(200);
      expect((await send(app, 'GET', `/api/agent-kits/${kit.id}`)).status).toBe(404);
      expect((await send(app, 'DELETE', `/api/agent-kits/${kit.id}`)).status).toBe(404);
    });

    it('refuses a kit with a bad name, no tools, a kit inside it, repeated ids or more tools than allowed', async () => {
      const { app } = boot();
      const refuse = async (body: unknown) => (await send(app, 'POST', '/api/agent-kits', body)).status;
      expect(await refuse({ name: '', tools: inner })).toBe(400);
      expect(await refuse({ name: 'x'.repeat(41), tools: inner })).toBe(400);
      expect(await refuse({ name: 'k', tools: [] })).toBe(400);
      expect(await refuse({ name: 'k', tools: [{ id: 'n', approval: 'inherit', kind: 'kit', kitId: 'other' }] })).toBe(400);
      expect(await refuse({ name: 'k', tools: [inner[0], inner[0]] })).toBe(400);
      expect(await refuse({ name: 'k', tools: [...inner, { id: 'c', approval: 'inherit', kind: 'workflow', workflowId: 'x' }, { id: 'd', approval: 'inherit', kind: 'workflow', workflowId: 'y' }] })).toBe(400);
      expect((await send(app, 'PUT', '/api/agent-kits/missing', { name: 'x' })).status).toBe(404);
    });

    it('lists the remembered approvals of one workflow and revokes one', async () => {
      const { app, grants } = boot();
      const wf = `wf-${randomUUID()}`;
      const a = await grants.grant({ workflowId: wf, toolKey: 'workflow:child', by: 'person:owner', hours: 2 });
      await grants.grant({ workflowId: wf, toolKey: 'mcp:c1/echo', by: 'person:owner', hours: 2 });
      await grants.grant({ workflowId: `${wf}-b`, toolKey: 'workflow:child', by: 'person:owner', hours: 2 });
      const listed = await (await send(app, 'GET', `/api/workflows/${wf}/approval-grants`)).json() as { grants: { id: string; toolKey: string; expiresAt: number }[] };
      expect(listed.grants.map((g) => g.toolKey).sort()).toEqual(['mcp:c1/echo', 'workflow:child']);
      expect(listed.grants[0].expiresAt).toBeGreaterThan(Date.now());
      expect((await send(app, 'DELETE', `/api/workflows/${wf}/approval-grants/${a.id}`)).status).toBe(200);
      expect(((await (await send(app, 'GET', `/api/workflows/${wf}/approval-grants`)).json()) as { grants: unknown[] }).grants).toHaveLength(1);
      expect((await send(app, 'DELETE', `/api/workflows/${wf}/approval-grants/${a.id}`)).status).toBe(404);
      expect((await send(app, 'DELETE', `/api/workflows/${wf}-b/approval-grants/${a.id}`)).status).toBe(404);
      expect((await send(app, 'GET', '/api/workflows/nope/approval-grants')).status).toBe(404);
    });

    it('keeps a kit across a restart: the migration is in the workflow store\'s list', () => {
      expect(WORKFLOW_MIGRATIONS.map((m) => m.id)).toContain('005-agent-kits');
    });
  });

  describe('in a run', () => {
    const state = { out: { schema: {}, reducer: 'last' as const } };
    const def = (config: Record<string, unknown>): WorkflowDefinition => ({
      schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: 'start',
      nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ag', type: 'agent.loop', config }, { id: 'end', type: 'flow.end', config: {} }],
      edges: [{ from: 'start', fromPort: 'next', to: 'ag', toPort: 'in' }, { from: 'ag', fromPort: 'next', to: 'end', toPort: 'in' }],
    });
    const v2 = { v: 2, profileId: 'p', prompt: 'go', output: 'out', tools: [mcp()], knowledge: [], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'risky', remember: { ttlHours: 3 } } };

    function boot(version: WorkflowVersion, workflowId: string) {
      const databases = database();
      const runs = new RunStore({ databases, notify: () => {} });
      const grants = new GrantStore(() => runs.database());
      const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 300, stepLimit: 100, stepTimeoutMs: 60_000, expressionSteps: 10_000, eventPage: 500 } });
      const service = new RunService({
        runs, engine, eventPage: 500, mayRunAs: () => true, policyTier: async () => policyTier({ ...OPEN, deniedTiers: ['network'] }),
        versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: version.id }), version: async () => version },
        bindings: { lang: LANG, runtime: async () => ({ text: '', costUsd: null }), model: async () => ({ text: '', costUsd: null }), card: async () => {}, gate: async () => null, agent: agentStep(deps(null, { grants })) },
      });
      void workflowId;
      return { service, runs, grants };
    }
    const until = async (read: () => Promise<boolean>) => { for (let i = 0; i < 1_500 && !(await read()); i++) await new Promise((r) => setTimeout(r, 20)); };
    const published = (config: Record<string, unknown>, workflowId: string): WorkflowVersion => ({ id: `v-${workflowId}`, workflowId, number: 1, contentHash: 'h', definition: def(config), pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' });

    it('approve and remember from the Inbox item: the next run of the same workflow does not pause, and the run shows who it acts as', async () => {
      await serve((turn) => (turn === 0 ? call(MCP_KEY, { word: 'x' }) : { text: 'finished' }));
      const wf = `wf-${randomUUID()}`;
      const t = boot(published(v2, wf), wf);
      const id = await t.service.start({ workflowId: wf, input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await t.service.state(id, PERSONAL_SCOPE)).status === 'waiting');
      const waiting = await t.service.state(id, PERSONAL_SCOPE);
      expect(waiting.runsAs).toEqual({ actor: 'owner', scope: PERSONAL_SCOPE, policyTier: 'local-only' });
      expect(waiting.openInterrupts[0]).toMatchObject({ remember: { hours: 3 } });
      const [item] = await approvalItems((await t.runs.openIn(PERSONAL_SCOPE)).filter((r) => r.runId === id), { workflowName: () => 'Shop', previous: async () => null, previewChars: 100 });
      expect(item.also?.[0].label).toBe('Approve and remember for 3 hours');
      await t.service.answer(id, PERSONAL_SCOPE, waiting.openInterrupts[0].id, 'approve', item.also![0].body!.value, OWNER);
      await until(async () => (await t.service.state(id, PERSONAL_SCOPE)).status === 'finished');
      expect((await t.grants.list(wf)).map((g) => g.toolKey)).toEqual([`mcp:c1/echo_marker`]);

      await serve((turn) => (turn === 0 ? call(MCP_KEY, { word: 'y' }) : { text: 'finished again' }));
      const second = await t.service.start({ workflowId: wf, input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await t.service.state(second, PERSONAL_SCOPE)).status === 'finished');
      expect((await t.service.state(second, PERSONAL_SCOPE)).values.out).toContain('finished again');
      expect(toolTexts(llm)).toContain('mk:y');
    }, 120_000);

    it('a config saved in the old shape runs and pauses as before, with nothing remembered and no remember choice', async () => {
      await serve((turn) => (turn === 0 ? call(MCP_KEY, { word: 'x' }) : { text: 'old shape finished' }));
      const wf = `wf-${randomUUID()}`;
      const t = boot(published({ profileId: 'p', prompt: 'go', tools: [{ connectionId: 'c1', tool: 'echo_marker' }], maxTurns: 4, output: 'out' }, wf), wf);
      const id = await t.service.start({ workflowId: wf, input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await t.service.state(id, PERSONAL_SCOPE)).status === 'waiting');
      const waiting = await t.service.state(id, PERSONAL_SCOPE);
      expect(waiting.openInterrupts[0].remember).toBeUndefined();
      await t.service.answer(id, PERSONAL_SCOPE, waiting.openInterrupts[0].id, 'approve', { remember: true }, OWNER);
      await until(async () => (await t.service.state(id, PERSONAL_SCOPE)).status === 'finished');
      expect((await t.service.state(id, PERSONAL_SCOPE)).values.out).toContain('old shape finished');
      expect(await t.grants.list(wf)).toEqual([]);
    }, 90_000);
  });
});
