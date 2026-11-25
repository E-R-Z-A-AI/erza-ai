import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { RespondConfig } from '../../server/src/features/workflows/nodes/trigger/respond/spec.ts';
import { step } from '../../server/src/features/workflows/nodes/trigger/respond/step.ts';
import { ReplyWaiter } from '../../server/src/features/workflows/triggers/inbound/respond.ts';

const ctx = (config: Record<string, unknown>, bindings: { replyBytes?: number } = { replyBytes: 100 }) => ({
  node: { id: 'r', type: 'webhook.respond', config }, bindings, evaluate: (e: { src: string }) => JSON.parse(e.src),
}) as never;

describe('webhook.respond', () => {
  it('refuses a redirect or a status below 200, and has no header field', () => {
    for (const status of [199, 300, 301, 302, 399, 600]) expect(RespondConfig.safeParse({ status }).success, String(status)).toBe(false);
    for (const status of [200, 204, 299, 400, 404, 503]) expect(RespondConfig.safeParse({ status }).success, String(status)).toBe(true);
    expect(RespondConfig.safeParse({ headers: { 'set-cookie': 'a=1' } }).success).toBe(false);
    expect(RespondConfig.safeParse({ contentType: 'html' }).success).toBe(false);
  });

  it('writes the reply, and fails rather than truncates past the byte cap', async () => {
    expect(await step.run(ctx({ status: 201, body: { lang: 'cel', src: '{"ok":true}' }, output: 'out' }))).toEqual({ port: 'next', writes: { out: { status: 201, contentType: 'json', body: { ok: true } } } });
    expect(await step.run(ctx({ contentType: 'text', body: 'hello' }))).toMatchObject({ writes: { webhook_reply: { status: 200, contentType: 'text', body: 'hello' } } });
    expect(() => step.run(ctx({ body: 'x'.repeat(200) }))).toThrow(/ACC_WORKFLOW_WEBHOOK_REPLY_BODY_BYTES/);
    expect(() => step.run(ctx({ body: 'x' }, {}))).toThrow(/No webhook caller/);
  });
});

describe('ReplyWaiter', () => {
  const def = { nodes: [{ id: 'r', type: 'webhook.respond', config: { output: 'answer' } }] };
  const waiter = (run: () => unknown, maxWaiting = 2) => new ReplyWaiter({ runs: { get: async () => run() } as never, workflows: { version: async () => ({ definition: def }) } as never, pollMs: 5, maxWaiting });
  const call = async (w: ReplyWaiter, waitMs = 50) => {
    const outcomes: string[] = [];
    const app = new Hono();
    app.get('/', (c) => w.answer(c, 'run-1', waitMs, (o) => outcomes.push(o)));
    const res = await app.request('/');
    return { status: res.status, type: res.headers.get('content-type'), text: await res.text(), outcomes, headers: [...res.headers.keys()] };
  };

  it('sends the reply as given: status, JSON or text, and no other header', async () => {
    const got = await call(waiter(() => ({ workflowId: 'w', versionId: 'v', status: 'running', vars: { values: { answer: { status: 201, contentType: 'json', body: { id: 7 } }, secret_state: 'hidden' } } })));
    expect(got).toMatchObject({ status: 201, text: '{"id":7}', outcomes: ['reply'] });
    expect(got.headers).toEqual(['content-type']);
    const text = await call(waiter(() => ({ status: 'running', vars: { values: { answer: { status: 400, contentType: 'text', body: 'no' } } } })));
    expect(text).toMatchObject({ status: 400, text: 'no' });
    expect(text.type).toMatch(/^text\/plain/);
  });

  it('a run that ended with no reply gives 200 with the run id and status only; a parked run 202 at once', async () => {
    const ended = await call(waiter(() => ({ status: 'finished', vars: { values: { other: 'state' } }, output: { private: 1 } })));
    expect(ended).toMatchObject({ status: 200, outcomes: ['ended'] });
    expect(JSON.parse(ended.text)).toEqual({ runId: 'run-1', status: 'finished' });
    const started = Date.now();
    const parked = await call(waiter(() => ({ status: 'waiting', vars: { values: {} } })), 5_000);
    expect(parked).toMatchObject({ status: 202, text: '{"runId":"run-1"}' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('a wait never passes its cap, and an error answers 202 with no run data', async () => {
    const started = Date.now();
    expect(await call(waiter(() => ({ status: 'running', vars: { values: {} } })), 60)).toMatchObject({ status: 202, outcomes: ['timeout'] });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(await call(waiter(() => { throw new Error('db down'); }))).toMatchObject({ status: 202, text: '{"runId":"run-1"}' });
  });

  it('answers 202 at once past the most waiting callers, and frees each slot when done', async () => {
    const w = waiter(() => ({ status: 'running', vars: { values: {} } }), 1);
    const slow = call(w, 200);
    await new Promise((r) => setTimeout(r, 20));
    expect(w.open).toBe(1);
    expect(await call(w, 200)).toMatchObject({ status: 202, outcomes: ['busy'] });
    await slow;
    expect(w.open).toBe(0);
  });

  it('a reply with an invalid status is not sent as a reply', async () => {
    const got = await call(waiter(() => ({ status: 'finished', vars: { values: { answer: { status: 302, contentType: 'json', body: 'x' } } } })));
    expect(got.status).toBe(200);
  });
});
