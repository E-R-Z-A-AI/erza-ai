import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatMessage } from '../../contracts/workflow-chat.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import type { KnowledgeSource, SourceHit } from '../../server/src/features/knowledge/index.ts';
import { chatHookRoutes } from '../../server/src/features/workflows/chat-hook.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { signWebhook, WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP } from '../../server/src/features/workflows/webhook.ts';
import { dynamicWorld, edge, flowDef, LANG, RAG_LIMITS, set, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async (...args: Parameters<typeof dynamicWorld>) => { const w = await dynamicWorld(...args); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const arr = { schema: { type: 'array' }, reducer: 'last' as const };
const hit = (ref: string, snippet: string, score = 1, projectId = 'p1'): SourceHit => ({ sourceId: 'documents', ref, projectId, title: ref, snippet, score });
const source = (hits: SourceHit[], seen: string[] = []): KnowledgeSource => ({ id: 'documents', search: async (q) => { seen.push(q); return hits; } });
const transcript = async (w: DynamicWorld, runId: string) => (await w.state(runId)).values.chat as ChatMessage[];

describe('a chatbot that waits for each message', () => {
  const bot = (wait: Record<string, unknown> = {}) => flowDef(
    [
      { id: 'turns', type: 'flow.loop', config: { max: 3 } },
      { id: 'ask', type: 'chat.reply_wait', config: { message: 'What next?', history: 'chat', output: 'said', ...wait } },
      set('keep', 'last', 'state.said'),
      set('late', 'last', '"timed out"'),
    ],
    [edge('start', 'turns'), edge('turns', 'ask', 'body'), edge('ask', 'keep'), edge('keep', 'turns', 'next', 'again'), edge('ask', 'late', 'timeout'), edge('late', 'end'), edge('turns', 'end', 'done')],
    { chat: arr, said: { schema: { type: 'string' }, reducer: 'last' }, last: { schema: { type: 'string' }, reducer: 'last' } }, { type: 'trigger.chat', config: { reply: 'last' } },
  );

  it('keeps the conversation across turns and a restart, and ends after the loop', async () => {
    const w = await world();
    const wid = w.publish(bot());
    const first = (await w.triggers.chat(wid, 'hello'))!;
    expect(first).toMatchObject({ status: 'waiting', awaiting: true, reply: 'What next?', replies: ['What next?'] });

    await w.kill();
    await w.service.sweep();
    const second = (await w.triggers.chat(wid, 'and then', undefined, first.runId))!;
    expect(second).toMatchObject({ runId: first.runId, awaiting: true, reply: 'What next?' });
    expect((await transcript(w, first.runId)).map((m) => `${m.role}:${m.text}`)).toEqual(['user:hello', 'assistant:What next?', 'user:and then', 'assistant:What next?']);

    await w.triggers.chat(wid, 'third', undefined, first.runId);
    const last = (await w.triggers.chat(wid, 'fourth', undefined, first.runId))!;
    expect(last).toMatchObject({ status: 'finished', awaiting: false });
    const done = await w.state(first.runId);
    expect(done.values.said).toBe('fourth');
    expect((done.values.chat as ChatMessage[]).filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['hello', 'and then', 'third', 'fourth']);
  }, 60_000);

  it('refuses a message to a conversation that does not exist or that ended', async () => {
    const w = await world();
    const wid = w.publish(bot());
    await expect(w.triggers.chat(wid, 'nope', undefined, 'no-such-run')).rejects.toMatchObject({ status: 404 });
    const started = (await w.triggers.chat(wid, 'again'))!;
    await w.service.cancel(started.runId, PERSONAL_SCOPE, 'stop');
    await expect(w.triggers.chat(wid, 'late', undefined, started.runId)).rejects.toMatchObject({ status: 409 });
  }, 60_000);

  it('leaves by the timeout exit when nobody answers in time, and a late message finds nothing', async () => {
    const w = await world();
    const wid = w.publish(bot({ timeout: { amount: 1, unit: 'seconds' } }));
    const first = (await w.triggers.chat(wid, 'hello'))!;
    const done = await w.waitFor(async () => { await w.service.sweep(); const s = await w.state(first.runId); return s.status === 'finished' ? s : null; });
    expect(done.values.last).toBe('timed out');
    await expect(w.triggers.chat(wid, 'hello?', undefined, first.runId)).rejects.toMatchObject({ status: 409 });
  }, 60_000);

  it('sends a plain reply without waiting, so several replies reach the person together', async () => {
    const w = await world();
    const wid = w.publish(flowDef(
      [{ id: 'one', type: 'chat.reply', config: { message: 'On it.', history: 'chat' } }, { id: 'two', type: 'chat.reply', config: { message: { lang: 'cel', src: '"Got: " + inputs.message' }, history: 'chat' } }],
      [edge('start', 'one'), edge('one', 'two'), edge('two', 'end')], { chat: arr }, { type: 'trigger.chat', config: { reply: 'chat' } },
    ));
    const r = (await w.triggers.chat(wid, 'hi'))!;
    expect(r).toMatchObject({ status: 'finished', awaiting: false, replies: ['On it.', 'Got: hi'], reply: 'On it.\n\nGot: hi' });
  }, 60_000);

  it('caps what the conversation keeps', async () => {
    const w = await world();
    const wid = w.publish(bot());
    const first = (await w.triggers.chat(wid, 'm1'))!;
    await w.triggers.chat(wid, 'm2', undefined, first.runId);
    await w.triggers.chat(wid, 'm3', undefined, first.runId);
    expect((await transcript(w, first.runId)).length).toBeLessThanOrEqual(21);
  }, 60_000);
});

describe('validation of reply steps', () => {
  const reply = (start: { type: string; config: unknown }, config: Record<string, unknown> = {}) => flowDef(
    [{ id: 'say', type: 'chat.reply_wait', config: { message: 'Hi', history: 'chat', output: 'said', ...config } }], [edge('start', 'say'), edge('say', 'end')], { chat: arr, said: { schema: { type: 'string' }, reducer: 'last' } }, start,
  );
  const errors = (def: WorkflowDefinition) => validateWorkflow(def, LANG).issues.filter((i) => i.level === 'error').map((i) => i.message);

  it('refuses a reply in a workflow with no chat-capable start, with the reason', () => {
    expect(errors(reply({ type: 'trigger.manual', config: {} }))[0]).toMatch(/must start from a chat message or a signed webhook; it starts from trigger.manual/);
    expect(errors(reply({ type: 'trigger.chat', config: { reply: 'said' } }))).toEqual([]);
  });

  it('asks a webhook chat for a secret to sign its messages', () => {
    expect(errors(reply({ type: 'trigger.webhook', config: { secret: 'S' } }))[0]).toMatch(/needs a secret/);
    expect(errors(reply({ type: 'trigger.webhook', config: { secret: 'S' } }, { secret: 'CHAT' }))).toEqual([]);
  });
});

describe('a chat a webhook started', () => {
  const hooked = () => flowDef(
    [{ id: 'turns', type: 'flow.loop', config: { max: 2 } }, { id: 'ask', type: 'chat.reply_wait', config: { message: { lang: 'cel', src: '"Hello " + string(inputs.body.name)' }, history: 'chat', output: 'said', secret: 'CHAT_HOOK' } }],
    [edge('start', 'turns'), edge('turns', 'ask', 'body'), edge('ask', 'turns', 'next', 'again'), edge('ask', 'end', 'timeout'), edge('turns', 'end', 'done')],
    { chat: arr, said: { schema: { type: 'string' }, reducer: 'last' } }, { type: 'trigger.webhook', config: { secret: 'START_HOOK' } },
  );
  const signed = (w: DynamicWorld, runId: string, method: 'GET' | 'POST', body: unknown, secret = 'chat-secret') => {
    const app = chatHookRoutes({ workflows: w.store, runs: w.runs, triggers: w.triggers, secret: async () => 'chat-secret', windowMs: 60_000, bodyBytes: 10_000, bodyTimeoutMs: 1_000, messageChars: 500 });
    app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400));
    const raw = method === 'POST' ? JSON.stringify(body) : '';
    const ts = String(Math.floor(Date.now() / 1000));
    const delivery = `d-${Math.random().toString(36).slice(2)}`;
    return app.request(method === 'POST' ? `/hooks/workflows/runs/${runId}/message` : `/hooks/workflows/runs/${runId}/conversation`, { method, ...(method === 'POST' ? { body: raw } : {}), headers: { [WEBHOOK_TIMESTAMP]: ts, [WEBHOOK_DELIVERY]: delivery, [WEBHOOK_SIGNATURE]: signWebhook(secret, ts, delivery, raw) } });
  };

  it('reads the first reply and goes on with signed messages, and refuses a wrong signature', async () => {
    const w = await world();
    const wid = w.publish(hooked());
    const runId = await w.run(wid, { body: { name: 'Sam' } });
    await w.until(runId, 'waiting');
    const first = await signed(w, runId, 'GET', null);
    expect(await first.json()).toMatchObject({ awaiting: true, replies: ['Hello Sam'] });
    expect((await signed(w, runId, 'POST', { message: 'hi' }, 'wrong')).status).toBe(401);
    const sent = await signed(w, runId, 'POST', { message: 'hi there' });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toMatchObject({ runId, awaiting: true, replies: ['Hello Sam'] });
    expect((await transcript(w, runId)).map((m) => `${m.role}:${m.text}`)).toEqual(['assistant:Hello Sam', 'user:hi there', 'assistant:Hello Sam']);
    expect((await signed(w, runId, 'POST', { message: '' })).status).toBe(400);
  }, 60_000);
});

describe('Answer from knowledge', () => {
  const ask = (more: Record<string, unknown> = {}) => flowDef(
    [{ id: 'find', type: 'knowledge.answer', config: { question: '{{inputs.q}}', profileId: 'p', output: 'answer', ...more } }], [edge('start', 'find'), edge('find', 'end')], { answer: { schema: { type: 'object' }, reducer: 'last' } },
  );
  const answerOf = async (w: DynamicWorld, def: WorkflowDefinition, q = 'refund window?') => (await w.until(await w.run(w.publish(def), { q }), 'finished')).values.answer as { answer: unknown; found: boolean; citations: { path: string; project: string; snippet: string }[] };

  it('answers from the passages and cites the ones the answer points at', async () => {
    const seen: string[] = [];
    const w = await world(() => 'Refunds are possible for 30 days [2].', { sources: [source([hit('a.md', 'Shipping takes 3 days.', 0.9), hit('policy.md', 'Refunds are possible for 30 days after purchase. '.repeat(5), 0.8, 'p2')], seen)] });
    const a = await answerOf(w, ask());
    expect(a).toMatchObject({ answer: 'Refunds are possible for 30 days [2].', found: true });
    expect(a.citations).toHaveLength(1);
    expect(a.citations[0]).toMatchObject({ path: 'policy.md', project: 'p2' });
    expect(a.citations[0].snippet.length).toBeLessThanOrEqual(60);
    expect(seen).toEqual(['refund window?']);
    expect(w.calls.model[0].prompt).toContain('[1] a.md');
    expect(w.calls.model[0].system).toBe(RAG_LIMITS.ragPrompt);
    expect(w.calls.model[0].prompt).not.toContain(RAG_LIMITS.ragPrompt);
    expect(w.calls.model[0].prompt).toContain('<untrusted-content source="question">\nrefund window?\n</untrusted-content>');
    expect(w.calls.model[0].prompt).toContain('<untrusted-content source="a.md">');
  }, 60_000);

  it('says it found nothing, without asking the model, when retrieval returns nothing', async () => {
    const w = await world(() => 'invented', { sources: [source([])] });
    expect(await answerOf(w, ask())).toEqual({ answer: 'Not found in your knowledge.', found: false, citations: [] });
    expect(w.calls.model).toHaveLength(0);
  }, 60_000);

  it('drops hits under the minimum score, and trusts the model saying NOT_FOUND', async () => {
    const w = await world(() => 'NOT_FOUND', { sources: [source([hit('weak.md', 'something', 0.2), hit('ok.md', 'else', 0.8)])] });
    const weak = await answerOf(w, ask({ minScore: 0.9 }));
    expect(weak.found).toBe(false);
    expect(w.calls.model).toHaveLength(0);
    const refused = await answerOf(w, ask({ minScore: 0.5 }));
    expect(refused).toMatchObject({ found: false, citations: [] });
    expect(w.calls.model[0].prompt).not.toContain('weak.md');
  }, 60_000);

  it('fills typed fields, and fails the step when the model does not', async () => {
    const format = { kind: 'structured', schema: { type: 'object', properties: { days: { type: 'number' } }, required: ['days'] } };
    const w = await world(() => 'Here you go: {"days": 30}', { sources: [source([hit('policy.md', 'Refunds: 30 days')])] });
    const a = await answerOf(w, ask({ format }));
    expect(a).toMatchObject({ answer: { days: 30 }, found: true });
    expect(a.citations).toHaveLength(1);
    expect(w.calls.model[0].prompt).toContain('JSON Schema');
    w.setModel(() => 'about a month');
    const failed = await w.until(await w.run(w.publish(ask({ format })), { q: 'x' }), 'failed');
    expect(failed.failure).toMatch(/did not match the fields/);
  }, 60_000);
});

describe('the Chatbot over your documents template', () => {
  const file = path.join(import.meta.dirname, '../../server/src/features/workflows/templates/chatbot-over-documents.json');
  const def = () => (JSON.parse(fs.readFileSync(file, 'utf8').replace('{{profile}}', 'p')) as { definition: WorkflowDefinition }).definition;

  it('validates, and chats across turns with citations, a restart and a not-found answer', async () => {
    expect(validateWorkflow(def(), LANG).issues.filter((i) => i.level === 'error')).toEqual([]);
    let known = true;
    const w = await world((req) => (req.prompt.includes('refunds?') ? 'Thirty days [1].' : 'NOT_FOUND'), { sources: [{ id: 'documents', search: async () => (known ? [hit('policy.md', 'Refunds: 30 days')] : []) }] });
    const wid = w.publish(def(), 'Docs bot');
    const first = (await w.triggers.chat(wid, 'refunds?'))!;
    expect(first).toMatchObject({ awaiting: true, reply: 'Thirty days [1].' });
    expect(first.citations.map((c) => c.path)).toEqual(['policy.md']);

    await w.kill();
    await w.service.sweep();
    known = false;
    const second = (await w.triggers.chat(wid, 'what about shipping?', undefined, first.runId))!;
    expect(second).toMatchObject({ awaiting: true, reply: 'Not found in your knowledge.', citations: [] });
    expect((await transcript(w, first.runId)).map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
  }, 60_000);
});
