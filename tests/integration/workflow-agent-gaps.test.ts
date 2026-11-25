import { afterEach, describe, expect, it } from 'vitest';
import { AgentLoopConfigV2Schema, agentConfig } from '../../contracts/workflow-agent.ts';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import type { ResolvedProfile } from '../../server/src/features/sessions/index.ts';
import { agentStep, type AgentStepDeps } from '../../server/src/features/workflows/engine/agent-step.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { AgentSettings, AgentStepRequest } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { startFakeLlm, type FakeLlm, type LlmScript } from '../support/fake-llm.ts';
import { tempDir } from '../support/fixture.ts';

const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const LANG = celLanguage(2_000);
const TABLE = ['| name | rows |', '| --- | --- |', ...Array.from({ length: 10 }, (_, i) => `| t${i} | ${i} |`)].join('\n');
const DOCS: Record<string, Record<string, string>> = { p1: { 'AGENTS.md': TABLE, 'notes.md': 'notes' }, p2: { 'AGENTS.md': 'other project' } };
const VERDICT = { type: 'object', properties: { decision: { enum: ['approve', 'reject'] }, reason: { type: 'string' } }, required: ['decision', 'reason'] };
const call = (name: string, args: unknown = {}) => ({ calls: [{ name, args }] });
const toolTexts = (llm: FakeLlm) => llm.requests.at(-1)!.messages.filter((m) => m.role === 'tool').map((m) => JSON.stringify(m.content)).join('\n');
const base = { v: 2, profileId: 'p', prompt: 'go', output: 'out', tools: [], knowledge: [{ kind: 'project' }], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'risky', remember: null } };
const error = (issues: WorkflowDefinition['edges'] | { level: string; message: string }[]) => (issues as { level: string; message: string }[]).filter((i) => i.level === 'error');

const reads: { ref: string; sources?: string[]; projects?: string[] }[] = [];

describe('the agent step: whole documents, typed answers, unsure', () => {
  let llm: FakeLlm;
  const toClose: DatabaseProviders[] = [];
  afterEach(async () => { reads.length = 0; await llm?.close(); await Promise.all(toClose.splice(0).map((d) => d.close())); });
  const serve = async (script: LlmScript) => { llm = await startFakeLlm(script); };

  const flow = {
    limits: { foreachMax: 3, searchLimit: 2 },
    knowledge: async () => [],
    read: async (ref: string, sources: string[] | undefined, projects?: string[]) => {
      reads.push({ ref, sources, projects });
      return Object.entries(DOCS).filter(([id]) => !projects || projects.includes(id)).flatMap(([projectId, files]) => (ref in files ? [{ sourceId: sources?.[0] ?? 'knowledge-index', ref, projectId, title: ref, text: files[ref] }] : []));
    },
    memorySearch: async () => [], memoryOffer: async () => 'proposed' as const, startChild: async () => 'x',
  };
  const deps = (over: Partial<AgentStepDeps> = {}) => ({
    profiles: { resolve: (id: string) => ({ id, runtime: 'api', model: 'fake-model', launch: { baseUrl: llm.url } }) as ResolvedProfile },
    env: {}, mcp: { openTools: async () => ({ handles: [], close: async () => {} }) }, gate: async () => null, screen: () => ({ allow: true, reason: '' }), stop: async () => null,
    maxTokens: 1_000, maxTurns: 6, lastTurnPrompt: 'Answer now.', argChars: 200, outputChars: 50_000, readChars: 100, repairPrompt: 'Wrong: {reason} Again.', flow,
    ...over,
  }) as unknown as AgentStepDeps;
  const request = (settings: AgentSettings, over: Partial<AgentStepRequest> = {}): AgentStepRequest => ({ runId: 'r', nodeId: 'ag', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'owner', projectId: null, signal: new AbortController().signal, emit: () => {}, workflowId: 'w', profileId: 'p', prompt: 'go', tools: [], settings, ...over });

  describe('read_document', () => {
    it('is offered with search whenever a source is chosen, and not when the step turns it off', async () => {
      await serve(() => ({ text: 'ok' }));
      await agentStep(deps())(request({ knowledge: [{ kind: 'project' }] }));
      expect(llm.requests[0].tools).toEqual(['knowledge_search', 'knowledge_read']);
      await agentStep(deps())(request({ knowledge: [{ kind: 'project' }], readDocuments: false }));
      expect(llm.requests[1].tools).toEqual(['knowledge_search']);
    });

    it('returns a whole document that search only showed in part, inside the chosen project', async () => {
      await serve((turn) => (turn === 0 ? call('knowledge_read', { path: 'notes.md' }) : { text: 'done' }));
      await agentStep(deps())(request({ knowledge: [{ kind: 'project', projectId: 'p1' }] }));
      expect(toolTexts(llm)).toContain('notes');
      expect(reads.at(-1)).toMatchObject({ ref: 'notes.md', sources: ['knowledge-index'], projects: ['p1'] });
    });

    it('cuts at the configured size with a marker and reads on from the offset', async () => {
      const next = (messages: { role: string; content?: unknown }[]) => JSON.parse(String(messages.findLast((m) => m.role === 'tool')!.content)).nextOffset as number;
      await serve((turn, messages) => (turn === 0 ? call('knowledge_read', { path: 'AGENTS.md', projectId: 'p1' }) : turn === 1 ? call('knowledge_read', { path: 'AGENTS.md', projectId: 'p1', offset: next(messages) }) : { text: 'done' }));
      await agentStep(deps())(request({ knowledge: [{ kind: 'project', projectId: 'p1' }] }));
      const [first, second] = llm.requests.at(-1)!.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(String(m.content)) as { text: string; nextOffset: number | null; totalChars: number });
      expect(first.text).toContain('[truncated at 100 chars;');
      expect(first.nextOffset).toBe(100);
      expect(first.totalChars).toBe(TABLE.length);
      const part = (t: string) => t.replace(/\n\[truncated.*$/s, '');
      expect(part(first.text) + part(second.text)).toBe(TABLE.slice(0, 200));
    });

    it('never reads outside the sources: a document not listed or an unknown path is refused', async () => {
      await serve((turn) => (turn === 0 ? call('knowledge_read', { path: 'notes.md', projectId: 'p1' }) : turn === 1 ? call('knowledge_read', { path: '../../etc/passwd' }) : { text: 'done' }));
      await agentStep(deps())(request({ knowledge: [{ kind: 'documents', ids: ['p1:AGENTS.md'] }] }));
      expect(toolTexts(llm)).toContain('There is no document \\"notes.md\\"');
      expect(toolTexts(llm)).toContain('There is no document \\"../../etc/passwd\\"');
      expect(reads.some((r) => r.ref === 'notes.md' || r.ref.includes('passwd'))).toBe(false);
    });

    it('asks for the project when two hold the same path', async () => {
      await serve((turn) => (turn === 0 ? call('knowledge_read', { path: 'AGENTS.md' }) : { text: 'done' }));
      await agentStep(deps())(request({ knowledge: [{ kind: 'project', projectId: 'p1' }, { kind: 'project', projectId: 'p2' }] }));
      expect(toolTexts(llm)).toContain('Several projects hold \\"AGENTS.md\\" (p1, p2); give the projectId.');
    });
  });

  describe('structured output', () => {
    const settings: AgentSettings = { knowledge: [{ kind: 'project' }], answer: { kind: 'structured', schema: VERDICT } };

    it('asks for JSON mode with the schema, and keeps the object even when it came in prose and a fence', async () => {
      await serve(() => ({ text: 'Here is my verdict:\n```json\n{"decision":"approve","reason":"all rows match"}\n```' }));
      const out = await agentStep(deps())(request(settings));
      expect(out).toMatchObject({ value: { decision: 'approve', reason: 'all rows match' }, text: '{"decision":"approve","reason":"all rows match"}' });
      expect(llm.requests[0].responseFormat).toMatchObject({ type: 'json_object' });
      expect(String(llm.requests[0].messages[0].content)).toContain('"required":["decision","reason"]');
      expect(llm.requests).toHaveLength(1);
    });

    it('asks once more when the answer does not match, and uses the corrected one', async () => {
      await serve((_t, messages) => ({ text: messages.some((m) => JSON.stringify(m.content).includes('Wrong:')) ? '{"decision":"reject","reason":"no"}' : '{"decision":"maybe","reason":"x"}' }));
      const out = await agentStep(deps())(request(settings));
      expect(out).toMatchObject({ value: { decision: 'reject', reason: 'no' } });
      expect(llm.requests).toHaveLength(2);
      expect(JSON.stringify(llm.requests[1].messages.at(-1))).toContain('Wrong: The JSON does not match the schema');
    });

    it('fails the step with the reason when the repair is wrong too', async () => {
      await serve(() => ({ text: 'I cannot say' }));
      await expect(agentStep(deps())(request(settings))).rejects.toThrow('did not match the answer format, even after one more try. The text is not JSON.');
      expect(llm.requests).toHaveLength(2);
    });

    it('leaves a text answer exactly as it was: no JSON mode, no schema in the prompt', async () => {
      await serve(() => ({ text: 'plain words' }));
      const out = await agentStep(deps())(request({ knowledge: [{ kind: 'project' }] }));
      expect(out).toMatchObject({ text: 'plain words' });
      expect('value' in out).toBe(false);
      expect(llm.requests[0].responseFormat).toBeUndefined();
      expect(JSON.stringify(llm.requests[0].messages)).not.toContain('JSON Schema');
    });
  });

  describe('unsure', () => {
    it('offers report_unsure only when the step allows it, and returns the reason with the answer', async () => {
      await serve((turn) => (turn === 0 ? call('report_unsure', { reason: 'only 6 of 10 rows seen' }) : { text: 'about 6' }));
      const out = await agentStep(deps())(request({ knowledge: [{ kind: 'project' }], unsure: true }));
      expect(out).toMatchObject({ text: 'about 6', unsure: 'only 6 of 10 rows seen' });
      expect(llm.requests[0].tools).toContain('report_unsure');
      await serve(() => ({ text: 'fine' }));
      const plain = await agentStep(deps())(request({ knowledge: [{ kind: 'project' }] }));
      expect(plain).not.toHaveProperty('unsure');
      expect(llm.requests[0].tools).not.toContain('report_unsure');
    });
  });

  describe('config and validation', () => {
    it('a config without the new fields still reads as it did, and bad ones are named', () => {
      expect(agentConfig(base).format).toBeUndefined();
      expect(AgentLoopConfigV2Schema.safeParse({ ...base, format: { kind: 'structured', schema: { type: 'string' } } }).error?.issues[0].message).toContain('object with properties');
      expect(AgentLoopConfigV2Schema.safeParse({ ...base, reason: 'why' }).error?.issues[0].message).toContain('unsure');
      expect(AgentLoopConfigV2Schema.safeParse({ ...base, format: { kind: 'structured', schema: VERDICT }, unsure: true, reason: 'why' }).success).toBe(true);
    });

    const nodes = (config: object): WorkflowDefinition['nodes'] => [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ag', type: 'agent.loop', config }, { id: 'end', type: 'flow.end', config: {} }, { id: 'ask', type: 'human.approval', config: { message: 'Check this answer' } }];
    const edges = (unsure: boolean): WorkflowDefinition['edges'] => [
      { from: 'start', fromPort: 'next', to: 'ag', toPort: 'in' }, { from: 'ag', fromPort: 'next', to: 'end', toPort: 'in' },
      ...(unsure ? [{ from: 'ag', fromPort: 'unsure', to: 'ask', toPort: 'in' }, { from: 'ask', fromPort: 'approved', to: 'end', toPort: 'in' }, { from: 'ask', fromPort: 'rejected', to: 'end', toPort: 'in' }] : []),
    ];
    const def = (config: object, unsure: boolean): WorkflowDefinition => ({
      schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
      state: { out: { schema: {}, reducer: 'last' }, why: { schema: {}, reducer: 'last' } }, nodes: nodes(config), edges: edges(unsure),
    });
    it('the unsure port exists only when the step allows it', () => {
      expect(error(validateWorkflow(def({ ...base, unsure: true, reason: 'why' }, true), LANG).issues)).toEqual([]);
      expect(validateWorkflow(def(base, true), LANG).issues.map((i) => i.message).join()).toContain('has no out port "unsure"');
    });
  });

  describe('in a run', () => {
    const version = (config: object, unsure: boolean): WorkflowVersion => ({
      id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner',
      definition: {
        schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
        state: { out: { schema: {}, reducer: 'last' }, why: { schema: {}, reducer: 'last' } },
        nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ag', type: 'agent.loop', config }, { id: 'end', type: 'flow.end', config: {} }, ...(unsure ? [{ id: 'ask', type: 'human.approval', config: { message: 'Check this answer' } }] : [])],
        edges: [
          { from: 'start', fromPort: 'next', to: 'ag', toPort: 'in' }, { from: 'ag', fromPort: 'next', to: 'end', toPort: 'in' },
          ...(unsure ? [{ from: 'ag', fromPort: 'unsure', to: 'ask', toPort: 'in' }, { from: 'ask', fromPort: 'approved', to: 'end', toPort: 'in' }] : []),
        ],
      },
    });
    const config = { ...base, unsure: true, reason: 'why', format: { kind: 'structured', schema: VERDICT } };
    function boot(v: WorkflowVersion) {
      const databases = new DatabaseProviders({ dataDir: tempDir('agent-gaps'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
      toClose.push(databases);
      const runs = new RunStore({ databases, notify: () => {} });
      const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 300, stepLimit: 100, stepTimeoutMs: 60_000, expressionSteps: 10_000, eventPage: 500 } });
      return new RunService({
        runs, engine, eventPage: 500, mayRunAs: () => true,
        versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => v },
        bindings: { lang: LANG, runtime: async () => ({ text: '', costUsd: null }), model: async () => ({ text: '', costUsd: null }), card: async () => {}, gate: async () => null, agent: agentStep(deps()) },
      });
    }
    const until = async (read: () => Promise<boolean>) => { for (let i = 0; i < 1_500 && !(await read()); i++) await new Promise((r) => setTimeout(r, 20)); };
    const unsure: LlmScript = (turn) => (turn === 0 ? call('report_unsure', { reason: 'saw 6 of 10 rows' }) : { text: '{"decision":"approve","reason":"looks fine"}' });
    const finishedEvent = async (service: RunService, id: string) => (await service.events(id, PERSONAL_SCOPE, 0)).find((e) => e.kind === 'node-finished' && e.nodeId === 'ag');

    it('leaves by the unsure port to a person when it is connected, keeping the object and the reason', async () => {
      await serve(unsure);
      const service = boot(version(config, true));
      const id = await service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await service.state(id, PERSONAL_SCOPE)).status === 'waiting');
      const state = await service.state(id, PERSONAL_SCOPE);
      expect(state.openInterrupts[0]).toMatchObject({ nodeId: 'ask', question: 'Check this answer' });
      expect(state.values).toMatchObject({ out: { decision: 'approve', reason: 'looks fine' }, why: 'saw 6 of 10 rows' });
    }, 90_000);

    it('finishes on next when the port is not connected, and the run view event carries the reason', async () => {
      await serve(unsure);
      const service = boot(version(config, false));
      const id = await service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await service.state(id, PERSONAL_SCOPE)).status === 'finished');
      expect((await service.state(id, PERSONAL_SCOPE)).values.why).toBe('saw 6 of 10 rows');
      expect(await finishedEvent(service, id)).toMatchObject({ unsure: 'saw 6 of 10 rows' });
    }, 90_000);

    it('a sure answer takes next and leaves the reason empty', async () => {
      await serve(() => ({ text: '{"decision":"approve","reason":"ok"}' }));
      const service = boot(version(config, true));
      const id = await service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
      await until(async () => (await service.state(id, PERSONAL_SCOPE)).status === 'finished');
      expect((await service.state(id, PERSONAL_SCOPE)).values.why).toBe('');
      expect(await finishedEvent(service, id)).not.toHaveProperty('unsure');
    }, 90_000);
  });
});
