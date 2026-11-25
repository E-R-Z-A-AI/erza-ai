import { afterEach, describe, expect, it } from 'vitest';
import type { AssistantRouteResponse, AssistantTurn } from '../../contracts/api.ts';
import { createOwnerChat } from '../../server/src/features/owner-chat/index.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { ownerChatConfig } from '../../server/src/shared/config/owner-chat.ts';
import { Store } from '../../server/src/shared/store.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) removeTree(d); });
const MARKER = 'OKAPI-MARKER-93';
const answer = (text: string): AssistantRouteResponse => ({ decision: { route: 'answer', confidence: 1, reason: 'x' }, answer: { text, sources: [] } });

function chat(env: Record<string, string> = {}, reply: (text: string, history: AssistantTurn[]) => Promise<AssistantRouteResponse> = async () => answer('fine'), dir?: string) {
  const at = dir ?? tempDir('owner-chat');
  if (!dir) dirs.push(at);
  const clock = { t: Date.UTC(2026, 10, 22, 12) };
  const audit: AuditNote[] = [];
  const asked: { text: string; history: AssistantTurn[] }[] = [];
  const confirmed: string[] = [];
  const rejected: string[] = [];
  const c = createOwnerChat({
    config: { ...ownerChatConfig({ ACC_OWNER_CHAT: '1', ...env }), approvalChannelLang: 'en', assistantHistoryTurns: 4 },
    ask: async (text, history) => { asked.push({ text, history }); return reply(text, history); },
    confirm: async (id) => { confirmed.push(id); }, reject: async (id) => { rejected.push(id); },
    store: new Store(at), audit: (n) => audit.push(n), now: () => clock.t,
  });
  const say = (text: string, ago = 0) => c.handle({ text, sentAt: clock.t - ago });
  return { c, clock, audit, asked, confirmed, rejected, say, dir: at };
}

describe('talking with ERZA from Telegram', () => {
  it('answers through the Home chat path, carries the conversation, and masks what leaves', async () => {
    const w = chat({}, async (text) => answer(text.includes('key') ? `use api_key=sk-abcdefghijklmnopqrstu from https://internal.example/path?x=1 ${MARKER}` : `about ${text}`));
    expect((await w.say('how is the shop?'))!.text).toBe('about how is the shop?');
    const second = (await w.say('and the key?'))!.text;
    expect(w.asked[1].history).toEqual([{ asked: 'how is the shop?', answered: 'about how is the shop?' }]);
    expect(second).not.toContain('sk-abcdefghijklmnopqrstu');
    expect(second).toContain('internal.example');
    expect(second).not.toContain('/path?x=1');
    expect(JSON.stringify(w.audit)).not.toContain(MARKER);
    expect(JSON.stringify(w.audit)).not.toContain('shop');
    expect(w.audit.at(-1)).toMatchObject({ action: 'owner chat answered', outcome: 'answered' });
  });

  it('strips hidden direction marks before the request and cuts a long reply', async () => {
    const w = chat({ ACC_OWNER_CHAT_REPLY_CHARS: '100' }, async () => answer('x'.repeat(500)));
    const r = await w.say('hi‮evil‏');
    expect(w.asked[0].text).toBe('hievil');
    expect(r!.text.length).toBeLessThanOrEqual(101);
  });

  it('refuses a late, a long, a fast and an over-the-day message with one fixed line and asks nothing', async () => {
    const w = chat({ ACC_OWNER_CHAT_MESSAGE_CHARS: '20', ACC_OWNER_CHAT_BURST: '2', ACC_OWNER_CHAT_PER_MIN: '2', ACC_OWNER_CHAT_PER_DAY: '3' });
    expect((await w.say('old', 600_001))!.text).toMatch(/arrived late/);
    expect((await w.say('x'.repeat(21)))!.text).toMatch(/longer than/);
    await w.say('one');
    await w.say('two');
    expect((await w.say('three'))!.text).toMatch(/Too many/);
    expect(w.asked).toHaveLength(2);
    w.clock.t += 120_000;
    await w.say('four');
    expect((await w.say('five'))!.text).toMatch(/today's limit/);
    const again = chat({ ACC_OWNER_CHAT_PER_DAY: '3' }, undefined, w.dir);
    again.clock.t = w.clock.t;
    expect((await again.say('after a restart'))!.text).toMatch(/today's limit/);
    expect(again.asked).toEqual([]);
    expect(w.audit.filter((a) => a.action === 'owner chat refused').map((a) => a.outcome)).toEqual(['late', 'tooLong', 'tooFast', 'dayCap']);
  });

  it('fails closed on an error or a timeout, with no partial text', async () => {
    const broken = chat({}, async () => { throw new Error(`model down ${MARKER}`); });
    expect((await broken.say('hi'))!.text).toBe('Nothing was answered. Open ERZA.');
    const slow = chat({ ACC_OWNER_CHAT_TIMEOUT_MS: '1000' }, () => new Promise(() => {}));
    const started = Date.now();
    slow.clock.t = Date.now();
    expect((await slow.c.handle({ text: 'hi', sentAt: slow.clock.t }))!.text).toBe('Nothing was answered. Open ERZA.');
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(JSON.stringify(broken.audit)).not.toContain(MARKER);
  });

  it('turns a session proposal into buttons that act once, repeats a flagged request in full, and sends other proposals back to ERZA', async () => {
    const proposal = (route: 'session' | 'open', risk: boolean): AssistantRouteResponse => ({
      decision: { route, confidence: 0.9, reason: 'x' }, proposalId: `p-${route}`,
      proposal: { id: `p-${route}`, route, target: 'shop', label: 'Start a session in Shop: delete the old lo', projectId: null, expiresAt: new Date(Date.UTC(2026, 10, 22, 13)).toISOString(), risk: risk ? [{ flag: 'deletion', word: 'delete' }] : [], startsAt: null },
    });
    const w = chat({}, async (text) => proposal(text.startsWith('open') ? 'open' : 'session', true));
    const r = await w.say('delete the old logs folder');
    expect(r!.ask).toMatchObject({ kind: 'proposal', interruptId: 'p-session', risk: 'Start a session in Shop: delete the old logs folder' });
    expect(await w.c.proposals.open('proposal', 'p-session')).not.toBeNull();
    await w.c.proposals.decide('proposal', 'p-session', 'approve', 'telegram:1');
    expect(w.confirmed).toEqual(['p-session']);
    await expect(w.c.proposals.decide('proposal', 'p-session', 'approve', 'telegram:1')).rejects.toThrow();
    expect(w.confirmed).toHaveLength(1);
    const other = await w.say('open the board');
    expect(other!.ask).toBeUndefined();
    expect(other!.text).toMatch(/Open ERZA for that/);
    await new Promise((res) => setTimeout(res, 0));
    expect(w.rejected).toEqual(['p-open']);
  });
});
