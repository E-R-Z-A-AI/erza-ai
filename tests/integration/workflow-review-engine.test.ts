import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { chatHookRoutes } from '../../server/src/features/workflows/chat-hook.ts';
import { signWebhook, WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP } from '../../server/src/features/workflows/webhook.ts';
import { cel, dynamicWorld, edge, flowDef, state, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async () => { const w = await dynamicWorld(); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const sleeper = (required = false) => ({
  ...flowDef([{ id: 'nap', type: 'flow.wait', config: { duration: { amount: 60, unit: 'seconds' } } }], [edge('start', 'nap'), edge('nap', 'end')]),
  ...(required ? { inputs: { type: 'object', properties: { x: {} }, required: ['x'] } } : {}),
});
const calling = (workflowId: string) => flowDef(
  [{ id: 'call', type: 'flow.subworkflow', config: { workflowId, output: 'out' } }], [edge('start', 'call'), edge('call', 'end')], state('out'),
);

describe('cancelling a run reaches every run below it', () => {
  it('cancels a grandchild, not only the direct child', async () => {
    const w = await world();
    const grand = w.publish(sleeper(), 'grand');
    const kid = w.publish(calling(grand), 'kid');
    const top = await w.run(w.publish(calling(kid), 'top'));
    const grandRun = await w.waitFor(async () => (await w.runsOf(grand))[0]);
    await w.service.cancel(top, PERSONAL_SCOPE, 'stop');
    await w.waitFor(async () => (await w.state(grandRun.id)).status === 'cancelled');
  }, 60_000);
});

describe('flow.map when a later item cannot start', () => {
  it('cancels the children it already started', async () => {
    const w = await world();
    const kid = w.publish(sleeper(true), 'kid');
    const def = flowDef(
      [{ id: 'fan', type: 'flow.map', config: { items: cel('inputs.items'), workflowId: kid, input: { x: cel('item') }, output: 'results', concurrency: 3 } }],
      [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: { type: 'array' }, reducer: 'last' } },
    );
    const id = await w.run(w.publish(def), { items: [1, 2, null] });
    const done = await w.until(id, 'failed');
    expect(done.failure).toMatch(/needs "x"/);
    const started = await w.runsOf(kid);
    expect(started).toHaveLength(2);
    for (const r of started) await w.waitFor(async () => (await w.state(r.id)).status === 'cancelled');
  }, 60_000);
});

describe('a signed chat message', () => {
  it('is taken once: the same signed call replayed in the window is refused', async () => {
    const w = await world();
    const def = flowDef(
      [{ id: 'turns', type: 'flow.loop', config: { max: 3 } }, { id: 'ask', type: 'chat.reply_wait', config: { message: 'next?', history: 'chat', output: 'said', secret: 'CHAT_HOOK' } }],
      [edge('start', 'turns'), edge('turns', 'ask', 'body'), edge('ask', 'turns', 'next', 'again'), edge('ask', 'end', 'timeout'), edge('turns', 'end', 'done')],
      { chat: { schema: { type: 'array' }, reducer: 'last' }, said: { schema: { type: 'string' }, reducer: 'last' } }, { type: 'trigger.webhook', config: { secret: 'START_HOOK' } },
    );
    const runId = await w.run(w.publish(def), { body: {} });
    await w.until(runId, 'waiting');
    const app = chatHookRoutes({ workflows: w.store, runs: w.runs, triggers: w.triggers, secret: async () => 'chat-secret', windowMs: 60_000, bodyBytes: 10_000, bodyTimeoutMs: 1_000, messageChars: 500 });
    app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400));
    const raw = JSON.stringify({ message: 'refund 100' });
    const ts = String(Math.floor(Date.now() / 1000));
    const send = () => app.request(`/hooks/workflows/runs/${runId}/message`, { method: 'POST', body: raw, headers: { [WEBHOOK_TIMESTAMP]: ts, [WEBHOOK_DELIVERY]: 'd-1', [WEBHOOK_SIGNATURE]: signWebhook('chat-secret', ts, 'd-1', raw) } });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(409);
    const said = ((await w.state(runId)).values.chat as { role: string; text: string }[]).filter((m) => m.role === 'user');
    expect(said).toHaveLength(1);
  }, 60_000);
});
