import { afterEach, describe, expect, it } from 'vitest';
import type { ApprovalCard } from '../../contracts/inbox.ts';
import { SecretVault } from '../../server/src/features/access/index.ts';
import { ApprovalAnswers } from '../../server/src/features/approval-channels/answers.ts';
import { clean, outsideCard } from '../../server/src/features/approval-channels/channel-card.ts';
import { ApprovalDispatcher } from '../../server/src/features/approval-channels/dispatcher.ts';
import { SentLog } from '../../server/src/features/approval-channels/sent-log.ts';
import { TelegramError, type TelegramApi, type TelegramUpdate } from '../../server/src/shared/telegram-api.ts';
import { TelegramChannel } from '../../server/src/features/approval-channels/telegram-channel.ts';
import { TelegramLink } from '../../server/src/features/approval-channels/telegram-link.ts';
import { TelegramPoller } from '../../server/src/shared/telegram-poller.ts';
import { approvalText, confirmText } from '../../server/src/features/approval-channels/telegram-text.ts';
import { ActionTokens } from '../../server/src/features/approval-channels/tokens.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { approvalChannelsConfig } from '../../server/src/shared/config/approval-channels.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { RateLimiter } from '../../server/src/shared/rate-limit.ts';
import { Store } from '../../server/src/shared/store.ts';
import { KeyVault } from '../../server/src/shared/vault.ts';
import { isolatedEnv } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) removeTree(d); });
const fresh = () => { const dir = tempDir('approvals-h'); dirs.push(dir); return new Store(dir); };
const card = (over: Partial<ApprovalCard> = {}): ApprovalCard => ({
  runId: 'r1', interruptId: 'i1', workflowId: 'w1', workflowName: 'Weekly note', step: 'ask', question: 'Send it?', why: 'waits', preview: 'a: 1; b: 2', onApprove: 'goes on', onReject: 'stops',
  risk: null, dueAt: null, since: 'then', canNote: true, remember: null, ...over,
});
const NOW = Date.UTC(2026, 0, 1, 12, 0);
const TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const linkOf = (store: Store, pairMs = 60_000, pairTries = 3) => {
  const config = loadConfig({ ...isolatedEnv(store.dir), ACC_VAULT_PASSPHRASE: 'p' });
  return new TelegramLink(store, new SecretVault(new KeyVault(config, store, undefined, 'linux', 'k.json')), { pairMs, pairTries });
};
const limiter = (n = 60, now: () => number = Date.now) => new RateLimiter({ perMinute: n, burst: n, maxKeys: 10 }, now);

describe('what leaves for the chat', () => {
  it('puts the consequences and the deadline before the question, and caps and cleans long text', async () => {
    const evil = `Send‮ gnp.exe\n\n\n\n\nvisit https://evil.example/path?x=1 now\u0007${'x'.repeat(5000)}`;
    const shown = await outsideCard(card({ question: evil, dueAt: NOW, preview: 'secret: hunter2' }), { chars: 300, sendData: true });
    const text = approvalText(shown);
    expect(text.indexOf('If you approve')).toBeLessThan(text.indexOf('Question:'));
    expect(text.indexOf('Answer before')).toBeLessThan(text.indexOf('Question:'));
    expect(shown.question.length).toBeLessThanOrEqual(301);
    expect(shown.question.endsWith('…')).toBe(true);
    expect(shown.question).not.toMatch(/[‮\u0007]|\n\n\n/);
    expect(shown.question).toContain('evil.example now');
    expect(shown.question).not.toContain('https://');
    expect(shown.preview).toBe('secret: •••');
    const confirm = confirmText(shown);
    expect(confirm.indexOf('Approving will')).toBeLessThan(confirm.indexOf('Question:'));
    expect(clean('a\n\n\n\nb', 50)).toBe('a\n\nb');
  });

  it('sends no data by default: a field count, and for a risky step the risk sentence instead of the arguments', async () => {
    const o = { chars: 300, sendData: false };
    expect((await outsideCard(card(), o)).preview).toBe('2 fields. Open ERZA to see them.');
    const risky = await outsideCard(card({ risk: 'Runs "Send" on Mail.', question: 'Run it? Input: to=bob@x.com body=secret' }), o);
    expect(risky.question).toBe('Runs "Send" on Mail.');
    expect(JSON.stringify(risky)).not.toContain('secret');
  });

  it('keeps no question or data in the sent log', () => {
    const store = fresh();
    new SentLog(store).add('telegram', 'i1', { ref: '1:1', runId: 'r1', label: 'W: s' });
    expect(JSON.stringify(store.readJson('approval-sent.json', {}))).not.toMatch(/question|preview|Send it/);
  });
});

describe('connect messages from outside', () => {
  const setup = async (pairing = true) => {
    const store = fresh();
    const link = linkOf(store, 60_000, 100);
    await link.setToken(TOKEN);
    const code = pairing ? link.startPairing().code : '';
    const audit: AuditNote[] = [];
    const clock = { t: 0 };
    const api = { call: async () => ({}) } as unknown as TelegramApi;
    const make = (startLimiter: RateLimiter, refusedAuditMs = 60_000) => new TelegramChannel({
      api, link, answers: {} as ApprovalAnswers, sent: new SentLog(store), audit: (n) => audit.push(n), warn: () => {}, outside: async (c) => c,
      startLimiter, refusedAuditMs, now: () => clock.t,
    });
    const say = (channel: TelegramChannel, text: string, user = 5) => channel.handle({ update_id: 1, message: { message_id: 1, date: 0, text, chat: { id: user, type: 'private' }, from: { id: user } } } satisfies TelegramUpdate);
    return { link, code, audit, make, say, clock };
  };

  it('ignores /start silently with no live code or once paired, and audits no flood', async () => {
    const none = await setup(false);
    await none.say(none.make(limiter(100, () => none.clock.t)), '/start ABC');
    expect(none.audit).toEqual([]);
    const live = await setup();
    const channel = live.make(limiter(100, () => live.clock.t));
    for (let i = 0; i < 20; i++) await live.say(channel, `/start WRONG${i}`);
    expect(live.audit.filter((a) => a.outcome === 'refused')).toHaveLength(1);
    live.clock.t = 60_000;
    await live.say(channel, '/start WRONGX');
    expect(live.audit.filter((a) => a.outcome === 'refused')).toHaveLength(2);
    await live.say(channel, `/start ${live.code}`);
    expect(live.link.paired()).toMatchObject({ userId: '5' });
    const after = live.audit.length;
    await live.say(channel, `/start ${live.code}`);
    expect(live.audit).toHaveLength(after);
  });

  it('needs /start then a space or the end, and accepts /start@bot CODE', async () => {
    const t = await setup();
    const channel = t.make(limiter(100, () => t.clock.t));
    await t.say(channel, `/startnow ${t.code}`);
    await t.say(channel, `/start${t.code}`);
    expect(t.link.paired()).toBeNull();
    await t.say(channel, `/start@erza_bot ${t.code}`);
    expect(t.link.paired()).toMatchObject({ userId: '5' });
  });

  it('rate-limits /start by sender before anything is audited', async () => {
    const t = await setup();
    const channel = t.make(limiter(1, () => 0), 0);
    for (let i = 0; i < 10; i++) await t.say(channel, `/start NOPE${i}`, 9);
    expect(t.audit).toHaveLength(1);
  });
});

describe('dispatcher limits', () => {
  const harness = (over: { perMin?: number; max?: number; addFails?: boolean } = {}) => {
    const store = fresh();
    const out: string[] = [];
    const audit: AuditNote[] = [];
    const open: ApprovalCard[] = [];
    const clock = { t: NOW };
    const tokens = new ActionTokens(store);
    const sent = new SentLog(store);
    if (over.addFails) sent.add = () => { throw new Error('disk'); };
    const channel = {
      id: 'telegram', ready: async () => true,
      send: async (c: ApprovalCard) => { out.push(`send ${c.interruptId}`); return '1:1'; },
      notice: async (t: string) => { out.push(`notice ${t}`); },
      settle: async (_r: string, _l: string | null, t: string) => { out.push(`settle ${t}`); },
    };
    const answers = new ApprovalAnswers({ channel: 'telegram', tokens, enabled: () => true, allowed: () => null, open: async () => null, decide: async () => {}, audit: () => {}, limiter: limiter(1), tokenMaxMs: 60_000, confirmMs: 1000 });
    const d = new ApprovalDispatcher({ channel, answers, tokens, sent, open: async () => open, outcome: async () => 'x', allowed: () => true, maxPending: over.max ?? 50, perWorkflowPerMin: over.perMin ?? 50, audit: (n) => audit.push(n), warn: () => {}, now: () => clock.t });
    return { d, out, audit, open, clock, tokens };
  };

  it('on the pending cap, audits once and sends one notice', async () => {
    const h = harness({ max: 1 });
    h.open.push(card(), card({ interruptId: 'i2' }), card({ interruptId: 'i3' }));
    await h.d.sync();
    await h.d.sync();
    expect(h.out).toEqual(['send i1', 'notice 2 more approvals are waiting in ERZA.']);
    expect(h.audit.filter((a) => a.outcome === 'held in ERZA')).toHaveLength(1);
  });

  it('caps sends per workflow per minute and sends the rest later', async () => {
    const h = harness({ perMin: 1 });
    h.open.push(card(), card({ interruptId: 'i2' }));
    await h.d.sync();
    expect(h.out.filter((o) => o.startsWith('send'))).toEqual(['send i1']);
    expect(h.d.hasBacklog()).toBe(true);
    h.clock.t += 60_001;
    await h.d.sync();
    expect(h.out.filter((o) => o.startsWith('send'))).toEqual(['send i1', 'send i2']);
  });

  it('revokes the buttons and edits the message when the log cannot be written', async () => {
    const h = harness({ addFails: true });
    h.open.push(card());
    await h.d.sync();
    expect(h.out).toEqual(['send i1', 'settle Open ERZA to answer this one.']);
    expect(h.tokens.pending()).toBe(0);
  });
});

describe('answers after a failed delivery', () => {
  const gate = (decide: () => Promise<void>, audit: AuditNote[]) => {
    const c = card();
    const a = new ApprovalAnswers({ channel: 'telegram', tokens: new ActionTokens(fresh()), enabled: () => true, allowed: () => ({ user: '7', chat: '7' }), open: async () => c, decide, audit: (n) => audit.push(n), limiter: limiter(), tokenMaxMs: 10_000, confirmMs: 10_000 });
    return { a, offer: a.offer(c) };
  };
  const me = { user: '7', chat: '7' };

  it('says it was recorded when the run could not continue, revokes the sibling, and keeps no error text in the audit', async () => {
    const audit: AuditNote[] = [];
    const { a, offer } = gate(async () => { throw Object.assign(new Error('secret internal detail'), { status: 502, code: 'delivery-failed' }); }, audit);
    expect(await a.press(me, offer.approve!)).toMatchObject({ kind: 'done', delivered: false, say: expect.stringContaining('Recorded') });
    expect(await a.press(me, offer.reject)).toMatchObject({ kind: 'refused' });
    expect(JSON.stringify(audit)).not.toContain('secret internal detail');
  });

  it('refuses, revokes the sibling and keeps no message in the audit when the decision path fails otherwise', async () => {
    const audit: AuditNote[] = [];
    const { a, offer } = gate(async () => { throw new Error('private text'); }, audit);
    expect(await a.press(me, offer.approve!)).toMatchObject({ kind: 'refused' });
    expect(await a.press(me, offer.reject)).toMatchObject({ kind: 'refused' });
    expect(JSON.stringify(audit)).not.toContain('private text');
  });
});

describe('poller', () => {
  const setup = async (failWith: () => Error | null) => {
    const link = linkOf(fresh());
    await link.setToken(TOKEN);
    link.startPairing();
    const warns: string[] = [];
    let calls = 0;
    const api = { updates: async () => { calls++; const e = failWith(); if (e) throw e; return []; } } as unknown as TelegramApi;
    const poller = new TelegramPoller({ api, handle: async () => {}, active: () => link.active(), offset: link.offset, settings: { pauseMs: 10, seconds: 0, backoffMaxMs: 80 }, warn: (l) => warns.push(l) });
    return { poller, warns, calls: () => calls };
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('stops on a 401 and says so, then resumes after a new token', async () => {
    let fail: Error | null = new TelegramError('x', 401, null);
    const t = await setup(() => fail);
    t.poller.start();
    await wait(150);
    expect(t.poller.problem()).toBe('token-refused');
    const n = t.calls();
    await wait(100);
    expect(t.calls()).toBe(n);
    fail = null;
    t.poller.resume();
    await wait(80);
    expect(t.poller.problem()).toBeNull();
    t.poller.stop();
  });

  it('backs off after failures and honours retry_after', async () => {
    const t = await setup(() => new TelegramError('down', 500, null));
    t.poller.start();
    await wait(400);
    t.poller.stop();
    expect(t.calls()).toBeLessThan(10);
    expect(t.warns).toHaveLength(1);
    const slow = await setup(() => new TelegramError('slow', 429, 5_000));
    slow.poller.start();
    await wait(300);
    slow.poller.stop();
    expect(slow.calls()).toBe(1);
  });
});

describe('the address of the chat service', () => {
  it('must be https unless its host is allowed for private addresses', () => {
    expect(() => approvalChannelsConfig({ ACC_APPROVAL_CHANNEL_API_URL: 'http://tg.example.com' })).toThrow(/https/);
    expect(() => approvalChannelsConfig({ ACC_APPROVAL_CHANNEL_API_URL: 'http://127.0.0.1:9000' })).toThrow(/https/);
    expect(approvalChannelsConfig({ ACC_APPROVAL_CHANNEL_API_URL: 'http://127.0.0.1:9000/', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1' }).approvalChannelApiUrl).toBe('http://127.0.0.1:9000');
    expect(approvalChannelsConfig({}).approvalChannelApiUrl).toBe('https://api.telegram.org');
    expect(approvalChannelsConfig({}).approvalChannelSendData).toBe(false);
  });
});
