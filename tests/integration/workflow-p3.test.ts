import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { KnowledgeSourcesResponse } from '../../contracts/workflow-agent.ts';
import type { AssistantRouteResponse } from '../../contracts/assistant.ts';
import type { DraftFromPromptResponse, WorkflowChatTargetsResponse, WorkflowDefinition, WorkflowResponse, WorkflowsResponse, WorkflowVersionsResponse } from '../../contracts/workflows.ts';
import { DocumentStore } from '../../server/src/features/documents/store.ts';
import { expandPreset, preset } from '../../server/src/features/workflows/index.ts';
import { chat, type ChatDeps } from '../../server/src/features/workflows/triggers/chat.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { publishOk } from '../support/workflow-manifest.ts';

const str = { type: 'string' };
const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });
const def = (nodes: WorkflowDefinition['nodes'], edges: WorkflowDefinition['edges'], state: string[] = [], trigger: { type: string; config: unknown } = { type: 'trigger.manual', config: {} }): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: Object.fromEntries(state.map((k) => [k, { schema: str, reducer: 'last' as const }])), entry: 'start',
  nodes: [{ id: 'start', ...trigger }, ...nodes, { id: 'end', type: 'flow.end', config: {} }], edges,
});
const summary = def([{ id: 'ask', type: 'model.call', config: { profileId: '{{profile}}', prompt: 'Summarise the note.', output: 'summary' } }], [edge('start', 'ask'), edge('ask', 'end')], ['summary']);
const broken = { ...summary, edges: [edge('start', 'ghost'), edge('ask', 'end')] };
const reply = (definition: unknown, explanation = 'It summarises a note.') => JSON.stringify({ explanation, definition });

// An OpenAI-compatible endpoint that answers whole (the chat gateway does not stream), from a script of replies.
async function chatServer(script: (turn: number, messages: { role: string; content: string }[]) => string) {
  const seen: { role: string; content: string }[][] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const messages = (JSON.parse(raw) as { messages: { role: string; content: string }[] }).messages;
      seen.push(messages);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: script(seen.length - 1, messages) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

async function draftApp(script: Parameters<typeof chatServer>[0], env: Record<string, string> = {}) {
  const llm = await chatServer(script);
  closers.push(llm.close);
  return { llm, app: makeApp({ ACC_MODEL_CHAT_ADAPTER: 'openai-compatible', ACC_MODEL_CHAT_URL: llm.url, ACC_MODEL_CHAT_MODEL: 'fake', ...env }) };
}
const draft = (app: TestApp, body: Record<string, unknown>) => app.json<DraftFromPromptResponse & { error?: string }>('/api/workflows/draft-from-prompt', { method: 'POST', body });

describe('build a workflow from a prompt', () => {
  it('retries with the validator issues, keeps the valid result as a draft with placeholders listed as needs, and never publishes', async () => {
    const { app, llm } = await draftApp((_t, messages) => (messages.some((m) => m.role === 'assistant') ? reply(summary) : reply(broken)));
    const r = await draft(app, { prompt: 'Summarise each note I paste' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ attempts: 2, explanation: 'It summarises a note.', cost: { calls: 2, cloud: false } });
    // The one issue is the model still to choose: it blocks publishing, and the needs list names it too.
    expect(r.body.issues).toEqual([expect.objectContaining({ level: 'error', nodeId: 'ask', pointer: '/nodes/1/config/profileId' })]);
    expect(r.body.cost.promptChars).toBeGreaterThan(0);
    expect(r.body.needs).toEqual([expect.objectContaining({ kind: 'profile', nodeId: 'ask', pointer: '/nodes/1/config/profileId' })]);
    expect(llm.seen).toHaveLength(2);
    expect(llm.seen[0][0].content).toContain('agent.loop');
    expect(llm.seen[1].at(-1)!.content).toContain('ghost');

    const id = r.body.workflow.id;
    expect(r.body.draft.layout).toEqual({ nodes: {} });
    expect(r.body.workflow.publishedVersionId).toBeNull();
    expect((await app.json<WorkflowVersionsResponse>(`/api/workflows/${id}/versions`)).body.versions).toEqual([]);
    expect((await app.json<WorkflowsResponse>('/api/workflows')).body.workflows.find((w) => w.id === id)).toMatchObject({ publishedVersionId: null });
  }, 60_000);

  it('is refused with the reason when no Chat model is set, and creates nothing', async () => {
    const app = makeApp();
    const r = await draft(app, { prompt: 'Summarise notes' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Chat model/);
    expect((await app.json<WorkflowsResponse>('/api/workflows')).body.workflows).toEqual([]);
    expect((await draft(app, { prompt: '  ' })).status).toBe(400);
  });

  it('keeps the last proposal with its remaining issues when the attempts run out', async () => {
    const { app, llm } = await draftApp(() => reply(broken), { ACC_WORKFLOW_DRAFT_ATTEMPTS: '2' });
    const r = await draft(app, { prompt: 'Summarise notes' });
    expect(r.status).toBe(201);
    expect(r.body.attempts).toBe(2);
    expect(llm.seen).toHaveLength(2);
    expect(r.body.issues.some((i) => i.level === 'error' && i.message.includes('ghost'))).toBe(true);
    expect(r.body.workflow.publishedVersionId).toBeNull();
    expect((await app.json(`/api/workflows/${r.body.workflow.id}/publish`, { method: 'POST' })).status).toBe(409);
  }, 60_000);

  it('answers 502 when the model never returns a workflow, and a client scope needs a client', async () => {
    const { app } = await draftApp(() => 'sorry, I cannot', { ACC_WORKFLOW_DRAFT_ATTEMPTS: '1' });
    expect((await draft(app, { prompt: 'x' })).status).toBe(502);
    expect((await draft(app, { prompt: 'x', scope: 'client' })).status).toBe(400);
    expect((await app.json<WorkflowsResponse>('/api/workflows')).body.workflows).toEqual([]);
  });
});

describe('service connections: only the hook', () => {
  const github = def([{ id: 'issue', type: 'tool.mcp', config: { connection: '{{connection:GitHub}}', tool: 'create_issue', arguments: {}, output: 'made' } }], [edge('start', 'issue'), edge('issue', 'end')], ['made']);

  it('a step that still needs a connection says so in validation, in the draft needs, and blocks publishing', async () => {
    const { app } = await draftApp(() => reply(github));
    const r = await draft(app, { prompt: 'Open a GitHub issue' });
    expect(r.body.needs).toEqual([expect.objectContaining({ kind: 'connection', service: 'GitHub', label: 'needs: connection GitHub', nodeId: 'issue' })]);
    expect(r.body.issues).toEqual([expect.objectContaining({ level: 'error', message: 'needs: connection GitHub', nodeId: 'issue' })]);
    expect((await app.json(`/api/workflows/${r.body.workflow.id}/publish`, { method: 'POST' })).status).toBe(409);
  }, 60_000);

  it('a preset expanded without a connection carries the same placeholder', () => {
    const step = expandPreset(preset('github.create-issue')!, null);
    expect(step.config.connection).toBe('{{connection:GitHub}}');
    expect(expandPreset(preset('github.create-issue')!, 'conn-1').config.connection).toBe('conn-1');
  });
});

describe('knowledge sources', () => {
  const agent = (knowledge: unknown[]) => def([{ id: 'ag', type: 'agent.loop', config: { v: 2, profileId: '{{profile}}', prompt: 'go', output: 'out', tools: [], knowledge, memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'risky', remember: null } } }], [edge('start', 'ag'), edge('ag', 'end')], ['out']);
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) removeTree(d); });

  async function withDocument() {
    const root = tempDir('p3-docs');
    dirs.push(root);
    fs.writeFileSync(path.join(root, 'refunds.md'), '# Refunds\n');
    const app = makeApp();
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
    new DocumentStore(app.config, id).saveManifest({ indexedAt: new Date().toISOString(), model: app.config.documentsEmbedModel, files: { 'refunds.md': { bytes: 10, modifiedAt: 'x' } } } as never);
    return { app, id };
  }
  const messagesFor = async (app: TestApp, knowledge: unknown[]) => {
    const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'K' } })).body;
    const saved = await app.json<WorkflowResponse>(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: agent(knowledge) } });
    return saved.body.issues.map((i) => i.message).join(' | ');
  };

  it('lists projects, indexed documents with real ids, and no local vector store yet', async () => {
    const { app, id } = await withDocument();
    const r = (await app.json<KnowledgeSourcesResponse>(`/api/workflow-knowledge-sources?projectId=${id}`)).body;
    expect(r.projects).toEqual([expect.objectContaining({ id })]);
    expect(r.documents).toEqual([{ id: `${id}:refunds.md`, projectId: id, path: 'refunds.md' }]);
    expect(r.stores).toEqual([]);
    expect(r.storesNote).toMatch(/not available yet/);
    expect((await app.json('/api/workflow-knowledge-sources?projectId=nope')).status).toBe(404);
    expect((await app.json<KnowledgeSourcesResponse>('/api/workflow-knowledge-sources')).body.documents).toHaveLength(1);
  });

  it('validation accepts a real document id, refuses an unknown one, and refuses a vector store as not available yet', async () => {
    const { app, id } = await withDocument();
    expect(await messagesFor(app, [{ kind: 'documents', ids: [`${id}:refunds.md`] }])).not.toMatch(/document|Vector/);
    expect(await messagesFor(app, [{ kind: 'documents', ids: [`${id}:gone.md`] }])).toContain(`There is no indexed document "${id}:gone.md"`);
    expect(await messagesFor(app, [{ kind: 'documents', ids: ['refunds.md'] }])).toContain('There is no indexed document "refunds.md"');
    expect(await messagesFor(app, [{ kind: 'vector', storeId: 's1' }])).toContain('Vector stores are not available yet');
  });
});

describe('a message to a chat workflow from Ask ERZA', () => {
  const echo = def([{ id: 'say', type: 'data.set', config: { key: 'answer', value: { lang: 'cel', src: 'inputs.message + "!"' } } }], [edge('start', 'say'), edge('say', 'end')], ['answer'], { type: 'trigger.chat', config: { reply: 'answer' } });
  const approving = def([{ id: 'ok', type: 'human.approval', config: { message: 'Send it?' } }], [edge('start', 'ok'), edge('ok', 'end', 'approved'), edge('ok', 'end', 'rejected')], ['answer'], { type: 'trigger.chat', config: { reply: 'answer' } });

  async function publish(app: TestApp, name: string, definition: WorkflowDefinition): Promise<string> {
    const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name } })).body;
    const id = made.workflow.id;
    expect((await app.json(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition } })).status).toBe(200);
    expect((await publishOk(app, id)).status).toBe(200);
    return id;
  }
  const route = (app: TestApp, body: Record<string, unknown>) => app.json<AssistantRouteResponse & { error?: string }>('/api/assistant/route', { method: 'POST', body });

  it('lists live chat workflows only, answers with the run reply, and refuses an id that is not one', async () => {
    const app = makeApp();
    const id = await publish(app, 'Echo', echo);
    await publish(app, 'Manual only', def([], [edge('start', 'end')]));
    const off = await publish(app, 'Switched off', echo);
    await app.json(`/api/workflows/${off}/deactivate`, { method: 'POST' });
    expect((await app.json<WorkflowChatTargetsResponse>('/api/workflow-chats')).body.workflows).toEqual([{ id, name: 'Echo' }]);

    const r = await route(app, { text: 'hello', workflowId: id });
    expect(r.status).toBe(200);
    expect(r.body.answer?.text).toBe('hello!');
    expect(r.body.workflow).toMatchObject({ status: 'finished', inbox: false });
    expect((await route(app, { text: 'hello', workflowId: off })).status).toBe(404);
    expect((await route(app, { text: 'hello', workflowId: 'nope' })).status).toBe(404);
  }, 60_000);

  it('a project sees only the chat workflows whose live version is in its scope; without a project every one is listed', async () => {
    const app = makeApp();
    await publish(app, 'Anywhere', echo);
    const here = await publish(app, 'Here', { ...echo, settings: { projectId: 'p-here' } });
    await publish(app, 'Elsewhere', { ...echo, settings: { projectId: 'p-else' } });
    const { draft } = (await app.json<WorkflowResponse>(`/api/workflows/${here}`)).body;
    expect((await app.json(`/api/workflows/${here}/draft`, { method: 'PUT', body: { revision: draft.revision, definition: { ...echo, settings: { projectId: 'p-else' } } } })).status).toBe(200);
    const names = async (q: string) => (await app.json<WorkflowChatTargetsResponse>(`/api/workflow-chats${q}`)).body.workflows.map((w) => w.name).sort();
    expect(await names('?project=p-here')).toEqual(['Anywhere', 'Here']);
    expect(await names('?project=p-else')).toEqual(['Anywhere', 'Elsewhere']);
    expect(await names('')).toEqual(['Anywhere', 'Elsewhere', 'Here']);
  }, 60_000);

  it('a message sent from one project, or without saying where from, to a workflow live for another is refused; Home and the same project go through', async () => {
    const app = makeApp();
    const here = await publish(app, 'Here', { ...echo, settings: { projectId: 'p-here' } });
    const refused = await route(app, { text: 'hello', workflowId: here, projectId: 'p-else' });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/another project/);
    expect((await route(app, { text: 'hello', workflowId: here })).status).toBe(403);
    expect((await app.json(`/api/workflows/${here}/chat`, { method: 'POST', body: { message: 'hello' } })).status).toBe(403);
    expect((await route(app, { text: 'hello', workflowId: here, projectId: 'p-here' })).body.answer?.text).toBe('hello!');
    expect((await route(app, { text: 'hello', workflowId: here, projectId: null })).body.answer?.text).toBe('hello!');
    expect((await app.json(`/api/workflows/${here}/chat`, { method: 'POST', body: { message: 'hello', projectId: 'p-here' } })).status).toBe(200);
  }, 60_000);

  it('continuing a conversation checks the project of its run, even when its chat start is gone', async () => {
    const run = { id: 'r1', workflowId: 'w1', projectId: 'p-here', status: 'finished' };
    const d = { subscribers: { of: async () => [] }, runs: { get: async () => run, interruptsOf: async () => [] }, workflows: {}, service: {}, waitMs: 0, pollMs: 0 } as unknown as ChatDeps;
    for (const from of ['p-else', undefined]) await expect(chat(d, 'w1', 'hi', undefined, 'r1', from)).rejects.toThrow(/another project/);
    for (const from of ['p-here', null]) await expect(chat(d, 'w1', 'hi', undefined, 'r1', from)).rejects.toThrow(/ended/);
  });

  it('a run that parks for approval is reported with a pointer to the Inbox', async () => {
    const app = makeApp({ ACC_WORKFLOW_CHAT_WAIT_MS: '300' });
    const id = await publish(app, 'Approve first', approving);
    const r = await route(app, { text: 'send it', workflowId: id });
    expect(r.body.workflow).toMatchObject({ status: 'waiting', inbox: true });
    expect(r.body.answer?.text).toMatch(/Inbox/);
    await waitFor(async () => (await app.json<{ items: { kind: string }[] }>('/api/inbox')).body.items.some((i) => i.kind === 'approval'));
  }, 60_000);
});
