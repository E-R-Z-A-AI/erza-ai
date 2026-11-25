import { afterEach, describe, expect, it } from 'vitest';
import { chatRoutes } from '../../server/src/features/workflows/chat-routes.ts';
import { dynamicWorld, edge, flowDef, set, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const handedOff = () => flowDef(
  [{ id: 'staff', type: 'chat.handoff', config: { history: 'chat' } }, set('back', 'last', '"staff ended"'), set('late', 'last', '"nobody answered"')],
  [edge('start', 'staff'), edge('staff', 'back', 'back'), edge('staff', 'late', 'timeout'), edge('staff', 'late', 'unavailable'), edge('back', 'end'), edge('late', 'end')],
  { chat: { schema: { type: 'array' }, reducer: 'last' }, last: { schema: { type: 'string' }, reducer: 'last' } }, { type: 'trigger.chat', config: { reply: 'last' } },
);

describe('a handoff in ERZA\'s chat test', () => {
  it('AC-40: the conversation shows as handed to staff, Staff ends takes back and Nobody answers takes timeout', async () => {
    const w = await dynamicWorld();
    worlds.push(w);
    const wid = w.publish(handedOff());
    const app = chatRoutes({ triggers: w.triggers, messageChars: 2_000 });
    const first = (await w.triggers.chat(wid, 'I want a person'))!;
    expect(first).toMatchObject({ status: 'waiting', awaiting: false, handoff: true });
    const ended = await app.request(`/api/workflow-runs/${first.runId}/handoff`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outcome: 'back' }) });
    expect(await ended.json()).toMatchObject({ status: 'finished', reply: 'staff ended' });
    await expect(w.triggers.endHandoff(first.runId, 'back', 'person:test')).rejects.toMatchObject({ status: 409 });

    const second = (await w.triggers.chat(wid, 'anyone?'))!;
    expect((await w.triggers.endHandoff(second.runId, 'timeout', 'person:test'))).toMatchObject({ status: 'finished', reply: 'nobody answered' });
    const bad = await app.request(`/api/workflow-runs/${second.runId}/handoff`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outcome: 'approve' }) });
    expect(bad.ok).toBe(false);
  }, 60_000);
});
