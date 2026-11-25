import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentProjectsResponse, McpConnection, McpConnectionsResponse, PersonalResponse, PersonaResponse } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import type { KnowledgeSource } from '../../server/src/features/knowledge/sources.ts';
import { flowBindings, type FlowDeps } from '../../server/src/features/workflows/engine/flow-wiring.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { EngineLimits, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { serviceStep } from '../../server/src/features/workflows/engine/service-step.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { placementSentence } from '../../server/src/features/workflows/index.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { RAG_LIMITS } from '../support/dynamic-world.ts';
import { tempDir } from '../support/fixture.ts';
import { writeClaudeConfig } from '../support/library.ts';
import { MARKER_A, MARKER_B, MARKER_EVERY, twoProjects } from '../support/two-projects.ts';

const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const LANG = celLanguage(2_000);
const LIMITS: EngineLimits = { leaseMs: 300, stepLimit: 100, stepTimeoutMs: 60_000, expressionSteps: 10_000, eventPage: 500 };
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });

function flow(nodes: WorkflowDefinition['nodes']): WorkflowDefinition {
  const ids = ['start', ...nodes.map((n) => n.id), 'end'];
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: {}, reducer: 'last' }, answer: { schema: {}, reducer: 'last' } }, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }], edges: ids.slice(1).map((id, i) => edge(ids[i]!, id)),
  };
}

const projectsData: Record<string, string> = { A: `${MARKER_A} budget notes`, B: `${MARKER_B} budget notes` };
// What each project's index holds; a null scope is every project, as the real sources read it.
const source: KnowledgeSource = {
  id: 'knowledge-index',
  search: async (_q, scope) => Object.entries(projectsData).filter(([id]) => !scope.projects || scope.projects.includes(id)).map(([id, text]) => ({ sourceId: 'knowledge-index', ref: `${id}.md`, projectId: id, title: id, snippet: text, score: 1 })),
};
const bindings = (): Partial<RuntimeBindings> => ({
  flow: flowBindings({ limits: { foreachMax: 10, searchLimit: 5, ...RAG_LIMITS }, sources: () => [source], memory: { search: () => [] } } as unknown as FlowDeps),
  model: async (r) => ({ text: `answered from ${r.prompt.includes(MARKER_B) ? 'B' : r.prompt.includes(MARKER_A) ? 'A' : 'nothing'} [1]`, costUsd: 0 }),
});

describe('workflow steps stay in the run project (AC-15)', () => {
  const toClose: DatabaseProviders[] = [];
  afterEach(async () => { await Promise.all(toClose.splice(0).map((d) => d.close())); });

  async function world(def: WorkflowDefinition) {
    const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
    const databases = new DatabaseProviders({ dataDir: tempDir('steps'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    toClose.push(databases);
    const runs = new RunStore({ databases, notify: () => {} });
    const service = new RunService({
      runs, engine: new OwnRunner({ runs, lang: LANG, limits: LIMITS }), eventPage: 500, mayRunAs: () => true,
      versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version },
      bindings: { lang: LANG, runtime: async () => ({ text: '', costUsd: null }), card: async () => {}, gate: async () => null, ...bindings() } as RuntimeBindings,
    });
    return async (projectId?: string) => {
      const id = await service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER, ...(projectId ? { projectId } : {}) });
      for (let i = 0; i < 1_500 && !['finished', 'failed'].includes((await service.state(id, PERSONAL_SCOPE)).status); i++) await new Promise((r) => setTimeout(r, 20));
      const state = await service.state(id, PERSONAL_SCOPE);
      return JSON.stringify(state.values);
    };
  }

  it('knowledge.search reads the run project, a no-project run nothing, and a step that names a project that one', async () => {
    const search = (config: Record<string, unknown>) => flow([{ id: 'find', type: 'knowledge.search', config: { query: 'budget', output: 'out', ...config } }]);
    const own = await world(search({}));
    expect(await own('A')).toContain(MARKER_A);
    expect(await own('A')).not.toContain(MARKER_B);
    expect(await own()).not.toMatch(/MARKER_[AB]/);
    const byId = await world(search({ sources: ['knowledge-index'] }));
    expect(await byId('A')).not.toContain(MARKER_B);
    expect(await byId()).not.toMatch(/MARKER_[AB]/);
    const named = await world(search({ sources: [{ kind: 'project', projectId: 'B' }] }));
    expect(await named('A')).toContain(MARKER_B);
  }, 120_000);

  it('knowledge.answer answers from the run project only', async () => {
    const answer = await world(flow([{ id: 'ask', type: 'knowledge.answer', config: { question: 'budget?', profileId: 'p', output: 'answer' } }]));
    const inA = await answer('A');
    expect(inA).toContain('answered from A');
    expect(inA).not.toContain(MARKER_B);
    expect(await answer()).not.toMatch(/answered from [AB]/);
  }, 120_000);
});

describe('persona, account and connection placement at the step (AC-15, AC-19)', () => {
  it('agent.persona refuses a persona not placed in the run project, and starts no session', async () => {
    const t = await twoProjects();
    const made = await t.app.json<PersonaResponse>('/api/personas', { method: 'POST', body: { name: 'Reviewer', instructions: 'x', profileId: 'claude', denies: [] } });
    const id = made.body.persona.id;
    await t.app.json(`/api/personas/${id}/placement`, { method: 'PUT', body: { projects: [t.a.id] } });
    let started = 0;
    const run = sessionStep({
      labelChars: 120,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: () => { started++; throw new Error('no session should start'); }, get: () => undefined, cancel: () => {} } as never,
      projects: { get: (pid) => t.app.registry.get(pid) }, personas: t.app.services.personaDirectory, pollMs: 1,
    })!;
    const req = (projectId: string) => ({ projectId, personaId: id, prompt: 'go', nodeId: 'n', signal: new AbortController().signal, onHandle: () => {} }) as never;
    await expect(run(req(t.b.id))).rejects.toThrow(/does not work in this project/);
    expect(started).toBe(0);
  });

  it('service.action refuses an account not usable in the run project before any call', async () => {
    const t = await twoProjects();
    t.app.services.serviceConnections.store.save({ id: 'c1', service: 'gmail', name: 'Mail', auth: 'none', settings: {}, scopes: [], createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false });
    await t.app.json('/api/connections/c1/projects', { method: 'PUT', body: { projects: [t.a.id] } });
    const placements = t.app.services.serviceConnections.placements;
    let described = 0;
    const step = serviceStep({
      calls: { describe: () => { described++; throw new Error('not reached'); }, execute: async () => { throw new Error('not reached'); } },
      policy: async () => { throw new Error('not reached'); },
      placed: (cid, pid) => (placements.placed(cid, pid) ? null : placementSentence(cid, pid)),
    });
    const req = (projectId: string | null) => ({ connectionId: 'c1', service: 'gmail', action: 'x', input: {}, projectId, workflowId: 'w' }) as never;
    await expect(step(req(t.b.id))).rejects.toThrow(/not usable in this project/);
    await expect(step(req(null))).rejects.toThrow(/no project/);
    expect(described).toBe(0);
  });

  it('tool.mcp finds a connection only in a project that switched it on', async () => {
    const dir = tempDir('mcpscope');
    const script = path.join(dir, 'server.mjs');
    fs.writeFileSync(script, 'process.stdin.resume();');
    const claudeConfig = path.join(dir, 'claude.json');
    writeClaudeConfig(claudeConfig, { 'scope.srv': { type: 'stdio', command: process.execPath, args: [script] } });
    const t = await twoProjects({ ACC_CLAUDE_CONFIG: claudeConfig });
    const conn = (await t.app.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections.find((c: McpConnection) => c.name === 'scope.srv')!;
    const mcp = t.app.services.connections;
    expect((await mcp.specs([conn.id], t.a.id)).specs).toEqual([]);
    expect((await t.app.json(`/api/projects/${t.a.id}/mcp/${conn.id}`, { method: 'PUT', body: { enabled: true } })).status).toBe(200);
    expect((await mcp.specs([conn.id], t.a.id)).specs.map((s) => s.id)).toEqual([conn.id]);
    expect((await mcp.specs([conn.id], t.b.id)).specs).toEqual([]);
  });
});

describe('the personal space reads across projects (AC-17)', () => {
  it('lists A and B, refuses a project held back from memory, and refuses a project session', async () => {
    const t = await twoProjects();
    const space = (await t.app.json<PersonalResponse>('/api/personal', { method: 'POST' })).body.project;
    const token = t.app.sessions.tokens.issue({ sessionId: 'sp', projectId: space.id });
    const call = (name: string, body: unknown, who = token) => t.app.request(`/api/projects/${space.id}/tools/personal/${name}`, { method: 'POST', token: who, body });
    const listed = (await (await call('projects', {})).json()) as AgentProjectsResponse;
    expect(listed.projects.map((p) => p.name).sort()).toEqual(['alpha', 'beta']);
    expect((await call('knowledge-search', { project: t.a.name, query: 'budget' })).status).not.toBe(403);
    t.app.services.memory.setExcluded(t.b.id, true);
    expect((await call('knowledge-search', { project: t.b.name, query: 'budget' })).status).toBe(403);
    const inProject = t.app.sessions.tokens.issue({ sessionId: 'sa', projectId: t.a.id });
    expect((await t.app.request(`/api/projects/${t.a.id}/tools/personal/projects`, { method: 'POST', token: inProject, body: {} })).status).toBe(403);
    void MARKER_EVERY;
  });
});
