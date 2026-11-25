import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { AssistantConfirmResponse, AssistantRouteResponse, Project } from '../../contracts/api.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv, makeApp, waitFor, type TestApp } from '../support/app.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { ScriptedChat } from '../support/model-fakes.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
afterEach(() => vi.unstubAllGlobals());

const decision = (route: string, target: string, confidence = 0.9) => JSON.stringify({ reason: 'test', route, target, confidence });
const answerReply = (text: string, sources: string[] = []) => JSON.stringify({ answer: text, sources });

function setup(chat: ScriptedChat, env: Record<string, string> = {}) {
  const app = makeApp({ ACC_ASSISTANT_THRESHOLD: '0.6', ...env });
  app.services.models.chat = () => chat;
  return app;
}
const register = async (app: TestApp, name: string) => {
  const root = plainRepo('assist', name);
  dirs.push(root);
  return (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
};
const ask = (app: TestApp, text: string, projectId?: string) => app.json<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: { text, projectId } });

describe('chat adapters', () => {
  const chatModels = (adapter: string) => {
    const dir = tempDir('chat');
    const config = loadConfig({ ...isolatedEnv(dir), ACC_MODEL_CHAT_ADAPTER: adapter, ACC_MODEL_CHAT_URL: 'http://127.0.0.1:9/v1', ACC_MODEL_CHAT_MODEL: 'm', ACC_MODEL_CHAT_TEMPERATURE: '0.2' });
    return new ModelServices(config, new Store(dir), () => {});
  };
  const capture = (reply: unknown) => {
    const bodies: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      bodies.push({ url, body: JSON.parse(init.body as string) });
      return new Response(JSON.stringify(reply), { status: 200 });
    });
    return bodies;
  };

  it('ollama: think off, schema in format, temperature and num_predict, trace stripped', async () => {
    const sent = capture({ message: { content: '<think>hmm</think>{"a":1}' } });
    const out = await chatModels('ollama').chat()!.complete([{ role: 'user', content: 'x' }], { json: { type: 'object' }, maxTokens: 50 });
    expect(out).toBe('{"a":1}');
    expect(sent[0]!.url).toBe('http://127.0.0.1:9/v1/api/chat');
    expect(sent[0]!.body).toMatchObject({ model: 'm', stream: false, think: false, format: { type: 'object' }, options: { temperature: 0.2, num_predict: 50 } });
  });

  it('openai-compatible: json_schema response_format and max_tokens', async () => {
    const sent = capture({ choices: [{ message: { content: 'ok' } }] });
    expect(await chatModels('openai-compatible').chat()!.complete([{ role: 'user', content: 'x' }], { json: { type: 'object' } })).toBe('ok');
    expect(sent[0]!.url).toBe('http://127.0.0.1:9/v1/chat/completions');
    expect(sent[0]!.body).toMatchObject({ model: 'm', temperature: 0.2, response_format: { type: 'json_schema', json_schema: { name: 'reply', schema: { type: 'object' }, strict: true } } });
    expect(typeof sent[0]!.body.max_tokens).toBe('number');
  });
});

describe('quick assistant', () => {
  it('answers with grounding, and logs a hash rather than the request', async () => {
    const chat = new ScriptedChat(decision('answer', 'none'), answerReply('Hello there.'));
    const app = setup(chat);
    const r = await ask(app, 'my secret question');
    expect(r.body).toMatchObject({ decision: { route: 'answer' }, answer: { text: 'Hello there.', sources: [] } });
    expect(chat.calls[1]!.messages[0]!.content).toContain('[Data]');
    const rows = app.services.audit.snapshot({ area: 'assistant' }).rows;
    expect(rows[0]!.detail).not.toContain('secret');
  });

  it('constrains the target to listed ids and proposes instead of acting', async () => {
    const chat = new ScriptedChat(decision('open', 'view:models'));
    const app = setup(chat);
    const r = await ask(app, 'open models');
    const schema = chat.calls[0]!.json as { properties: { target: { enum: string[] } } };
    expect(schema.properties.target.enum).toContain('view:models');
    expect(r.body.proposalId).toBeTruthy();
    expect(r.body.proposal).not.toHaveProperty('prompt');
    const confirmed = await app.json<AssistantConfirmResponse>(`/api/assistant/proposals/${r.body.proposalId}/confirm`, { method: 'POST' });
    expect(confirmed.body.outcome).toEqual({ kind: 'open', view: 'models', projectId: null, focus: null });
    expect((await app.json(`/api/assistant/proposals/${r.body.proposalId}/confirm`, { method: 'POST' })).status).toBe(410);
  });

  it('asks instead of acting on low confidence, an unlisted target, or a failed call', async () => {
    const app = setup(new ScriptedChat(decision('open', 'view:models', 0.3), decision('skill', 'skill:nope'), new Error('timeout'), 'not json'));
    for (const text of ['open models', 'show the nope skill', 'anything', 'again']) {
      const r = await ask(app, text);
      expect(r.body.decision.route).toBe('answer');
      expect(r.body.proposalId).toBeUndefined();
      expect(r.body.answer?.text).toBeTruthy();
    }
  });

  it('a session proposal runs in the current project when none is named; reject removes it', async () => {
    const app = setup(new ScriptedChat(decision('session', 'none')));
    const p = await register(app, 'one');
    const r = await ask(app, 'could you put together a summary?', p.id);
    expect(r.body.proposal).toMatchObject({ route: 'session', target: p.id });
    expect((await app.json(`/api/assistant/proposals/${r.body.proposalId}/reject`, { method: 'POST' })).status).toBe(200);
    expect((await app.json(`/api/assistant/proposals/${r.body.proposalId}/confirm`, { method: 'POST' })).status).toBe(410);
  });

  it('starts an unanswered session proposal after the wait, but never one carrying a risk flag', async () => {
    const app = setup(new ScriptedChat(decision('session', 'none'), decision('session', 'none')), { ACC_AUTO_CONFIRM_WAIT_MS: '50' });
    const p = await register(app, 'one');
    const quiet = await ask(app, 'could you put together a summary?', p.id);
    const risky = await ask(app, 'delete the old drafts', p.id);
    expect(quiet.body.proposal?.startsAt).toBeTruthy();
    expect(risky.body.proposal).toMatchObject({ startsAt: null });
    expect(risky.body.proposal?.risk.length).toBeGreaterThan(0);
    await waitFor(async () => app.services.audit.snapshot({ area: 'assistant' }).rows.some((r) => r.action === 'proposal started without an answer'));
    const rows = app.services.audit.snapshot({ area: 'assistant' }).rows.filter((r) => r.action === 'proposal started without an answer');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'app', outcome: 'started' });
    expect((await app.json<AssistantConfirmResponse>(`/api/assistant/proposals/${quiet.body.proposalId}/confirm`, { method: 'POST' })).body.outcome).toMatchObject({ kind: 'session' });
    expect((await app.json(`/api/assistant/proposals/${risky.body.proposalId}/reject`, { method: 'POST' })).status).toBe(200);
  });

  it('shadow mode only logs the decision and answers', async () => {
    const app = setup(new ScriptedChat(decision('open', 'view:models'), answerReply('Models is a screen.')), { ACC_ASSISTANT_SHADOW: '1' });
    const r = await ask(app, 'open models');
    expect(r.body).toMatchObject({ shadow: true, decision: { route: 'open' }, answer: { text: 'Models is a screen.' } });
    expect(r.body.proposalId).toBeUndefined();
  });

  it('refuses without a chat model', async () => {
    const app = makeApp();
    expect((await ask(app, 'hello')).status).toBe(409);
  });
});
