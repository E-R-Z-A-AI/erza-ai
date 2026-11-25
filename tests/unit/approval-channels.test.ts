import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApprovalCard } from '../../contracts/inbox.ts';
import { SecretVault } from '../../server/src/features/access/index.ts';
import { ApprovalAnswers } from '../../server/src/features/approval-channels/answers.ts';
import { ApprovalDispatcher } from '../../server/src/features/approval-channels/dispatcher.ts';
import { SentLog } from '../../server/src/features/approval-channels/sent-log.ts';
import { TelegramLink } from '../../server/src/features/approval-channels/telegram-link.ts';
import { ActionTokens } from '../../server/src/features/approval-channels/tokens.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { RateLimiter } from '../../server/src/shared/rate-limit.ts';
import { Store } from '../../server/src/shared/store.ts';
import { KeyVault } from '../../server/src/shared/vault.ts';
import { isolatedEnv } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) removeTree(d); });
const fresh = () => { const dir = tempDir('approvals'); dirs.push(dir); return new Store(dir); };

const card = (over: Partial<ApprovalCard> = {}): ApprovalCard => ({
  runId: 'r1', interruptId: 'i1', workflowId: 'w1', workflowName: 'Weekly note', step: 'ask', question: 'Send it?', why: 'waits', preview: '', onApprove: 'goes on', onReject: 'stops',
  risk: null, dueAt: null, since: 'then', canNote: true, remember: null, ...over,
});

function gate(over: { risky?: boolean; open?: boolean; decide?: () => Promise<void>; enabled?: boolean; paired?: { user: string; chat: string } | null; rate?: number } = {}) {
  const clock = { t: 1_000_000 };
  const store = fresh();
  const tokens = new ActionTokens(store, () => clock.t);
  const audit: AuditNote[] = [];
  const decided: string[] = [];
  const current = card(over.risky ? { risk: 'Runs "Send" on mail: it would send something to other people.' } : {});
  const answers = new ApprovalAnswers({
    channel: 'telegram', tokens, enabled: () => over.enabled ?? true, allowed: () => (over.paired === undefined ? { user: '7', chat: '7' } : over.paired),
    open: async () => (over.open === false ? null : current),
    decide: over.decide ?? (async (r, i, d, by) => { decided.push(`${r}/${i}/${d}/${by}`); }),
    audit: (n) => audit.push(n), limiter: new RateLimiter({ perMinute: over.rate ?? 60, burst: over.rate ?? 60, maxKeys: 10 }, () => clock.t),
    tokenMaxMs: 60_000, confirmMs: 30_000, now: () => clock.t,
  });
  return { answers, tokens, audit, decided, clock, current };
}
const me = { user: '7', chat: '7' };

describe('action tokens', () => {
  it('is single use, expires, and keeps only a hash', () => {
    const clock = { t: 100 };
    const store = fresh();
    const tokens = new ActionTokens(store, () => clock.t);
    const t = tokens.issue({ runId: 'r', interruptId: 'i', decision: 'approve', step: 'answer', expiresAt: 200 });
    expect(fs.readFileSync(path.join(store.dir, 'approval-tokens.json'), 'utf8')).not.toContain(t);
    expect(tokens.take(t)).toMatchObject({ ok: true });
    expect(tokens.take(t)).toEqual({ ok: false, why: 'used' });
    expect(tokens.take('made-up')).toEqual({ ok: false, why: 'unknown' });
    const late = tokens.issue({ runId: 'r', interruptId: 'i', decision: 'reject', step: 'answer', expiresAt: 200 });
    clock.t = 200;
    expect(tokens.take(late)).toEqual({ ok: false, why: 'expired' });
  });

  it('revokes one approval or all of them', () => {
    const tokens = new ActionTokens(fresh(), () => 0);
    const a = tokens.issue({ runId: 'r', interruptId: 'a', decision: 'approve', step: 'answer', expiresAt: 10 });
    const b = tokens.issue({ runId: 'r', interruptId: 'b', decision: 'approve', step: 'answer', expiresAt: 10 });
    expect(tokens.pending()).toBe(2);
    tokens.revoke('a');
    expect(tokens.take(a)).toEqual({ ok: false, why: 'used' });
    tokens.revokeAll();
    expect(tokens.take(b)).toEqual({ ok: false, why: 'used' });
    expect(tokens.pending()).toBe(0);
  });
});

describe('answers from a chat', () => {
  it('decides once through the same path and refuses a replay', async () => {
    const g = gate();
    const offer = g.answers.offer(g.current);
    expect(await g.answers.press(me, offer.approve!)).toMatchObject({ kind: 'done', decision: 'approve' });
    expect(g.decided).toEqual(['r1/i1/approve/telegram:7']);
    expect(await g.answers.press(me, offer.approve!)).toMatchObject({ kind: 'refused' });
    expect(await g.answers.press(me, offer.reject)).toMatchObject({ kind: 'refused' });
    expect(g.decided).toHaveLength(1);
    expect(g.audit.map((a) => a.outcome)).toEqual(['approved', 'used', 'used']);
  });

  it('refuses the wrong user and the wrong chat without spending the token', async () => {
    const g = gate();
    const { approve } = g.answers.offer(g.current);
    expect(await g.answers.press({ user: '8', chat: '7' }, approve!)).toMatchObject({ kind: 'refused' });
    expect(await g.answers.press({ user: '7', chat: '8' }, approve!)).toMatchObject({ kind: 'refused' });
    expect(g.decided).toEqual([]);
    expect(g.audit.filter((a) => a.outcome === 'wrong sender')).toHaveLength(2);
    expect(await g.answers.press(me, approve!)).toMatchObject({ kind: 'done' });
  });

  it('refuses an expired token, a token that never existed, and a closed approval', async () => {
    const g = gate();
    const { approve } = g.answers.offer(g.current);
    g.clock.t += 60_001;
    expect(await g.answers.press(me, approve!)).toMatchObject({ kind: 'refused', say: expect.stringContaining('expired') });
    expect(await g.answers.press(me, 'abc')).toMatchObject({ kind: 'refused' });
    const closed = gate({ open: false });
    expect(await closed.answers.press(me, closed.answers.offer(closed.current).approve!)).toMatchObject({ kind: 'refused' });
    expect(closed.decided).toEqual([]);
  });

  it('ends the buttons at the approval deadline', async () => {
    const g = gate();
    const { approve } = g.answers.offer({ ...g.current, dueAt: g.clock.t + 1_000 });
    g.clock.t += 1_000;
    expect(await g.answers.press(me, approve!)).toMatchObject({ kind: 'refused' });
  });

  it('answers nothing when switched off, unpaired, or rate limited', async () => {
    for (const over of [{ enabled: false }, { paired: null }]) {
      const g = gate(over);
      expect(await g.answers.press(me, g.answers.offer(g.current).approve!)).toMatchObject({ kind: 'refused' });
      expect(g.decided).toEqual([]);
    }
    const g = gate({ rate: 2 });
    for (let i = 0; i < 2; i++) await g.answers.press(me, 'x');
    const { approve } = g.answers.offer(g.current);
    expect(await g.answers.press(me, approve!)).toMatchObject({ kind: 'refused', say: expect.stringContaining('Too many') });
    expect(g.decided).toEqual([]);
  });

  it('fails closed when the decision path errors, and the token stays spent', async () => {
    const g = gate({ decide: async () => { throw new Error('This approval was already answered.'); } });
    const { approve } = g.answers.offer(g.current);
    expect(await g.answers.press(me, approve!)).toMatchObject({ kind: 'refused' });
    expect(g.audit.at(-1)).toMatchObject({ outcome: 'failed' });
    expect(await g.answers.press(me, approve!)).toMatchObject({ kind: 'refused' });
  });

  it('asks a second tap for a risky approval, repeating what will happen, and only Confirm decides', async () => {
    const g = gate({ risky: true });
    const offer = g.answers.offer(g.current);
    const first = await g.answers.press(me, offer.approve!);
    expect(first).toMatchObject({ kind: 'confirm', card: { risk: expect.stringContaining('send something to other people') } });
    expect(g.decided).toEqual([]);
    const confirm = (first as { token: string }).token;
    expect(await g.answers.press(me, offer.approve!)).toMatchObject({ kind: 'refused' });
    expect(await g.answers.press({ user: '8', chat: '7' }, confirm)).toMatchObject({ kind: 'refused' });
    expect(await g.answers.press(me, confirm)).toMatchObject({ kind: 'done', decision: 'approve' });
    expect(g.decided).toEqual(['r1/i1/approve/telegram:7']);
    expect(await g.answers.press(me, confirm)).toMatchObject({ kind: 'refused' });
  });

  it('lets a risky approval be rejected in one tap, and the confirm button expires on its own', async () => {
    const g = gate({ risky: true });
    const offer = g.answers.offer(g.current);
    expect(await g.answers.press(me, offer.reject)).toMatchObject({ kind: 'done', decision: 'reject' });
    const h = gate({ risky: true });
    const first = await h.answers.press(me, h.answers.offer(h.current).approve!);
    h.clock.t += 30_001;
    expect(await h.answers.press(me, (first as { token: string }).token)).toMatchObject({ kind: 'refused' });
    expect(h.decided).toEqual([]);
  });
});

describe('telegram pairing', () => {
  const link = (clock = { t: 0 }) => {
    const store = fresh();
    const config = loadConfig({ ...isolatedEnv(store.dir), ACC_VAULT_PASSPHRASE: 'test passphrase' });
    const vault = new SecretVault(new KeyVault(config, store, undefined, 'linux', 'k.json'));
    return { link: new TelegramLink(store, vault, { pairMs: 1_000, pairTries: 2 }, () => clock.t), store, clock };
  };
  const TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  it('needs a saved bot token, then pairs once with the right code from one chat', async () => {
    const { link: l, store } = link();
    expect(() => l.startPairing()).toThrow(/token first/);
    await l.setToken(TOKEN);
    expect(fs.existsSync(path.join(store.dir, 'k.json'))).toBe(true);
    const { code } = l.startPairing();
    expect(fs.readFileSync(path.join(store.dir, 'approval-telegram.json'), 'utf8')).not.toContain(code);
    expect(l.claim(code, '5', '6')).toBe('paired');
    expect(l.paired()).toMatchObject({ chatId: '5', userId: '6' });
    expect(l.claim(code, '9', '9')).toBe('refused');
    expect(l.paired()).toMatchObject({ userId: '6' });
    expect(() => l.startPairing()).toThrow(/already connected/);
  });

  it('refuses an expired code, a wrong code, and cancels after too many tries', async () => {
    const t = link();
    await t.link.setToken(TOKEN);
    const { code } = t.link.startPairing();
    t.clock.t = 1_000;
    expect(t.link.claim(code, '5', '6')).toBe('refused');
    expect(t.link.paired()).toBeNull();
    const second = t.link.startPairing();
    expect(t.link.claim('WRONG1', '5', '6')).toBe('refused');
    expect(t.link.claim('WRONG2', '5', '6')).toBe('refused');
    expect(t.link.claim(second.code, '5', '6')).toBe('refused');
    expect(t.link.paired()).toBeNull();
  });

  it('refuses a token that is not a bot token, and reads nothing when the vault errors', async () => {
    const { link: l } = link();
    await expect(l.setToken('hello')).rejects.toThrow(/BotFather/);
    const store = fresh();
    const config = loadConfig(isolatedEnv(store.dir));
    const broken = new TelegramLink(store, new SecretVault(new KeyVault(config, store, async () => { throw new Error('no'); }, 'win32', 'x.json')), { pairMs: 1, pairTries: 1 });
    await expect(broken.setToken(TOKEN)).rejects.toThrow();
    expect(await broken.token()).toBeNull();
  });
});

describe('dispatcher', () => {
  it('sends an open approval once, updates the message when it closes elsewhere, and survives a channel failure', async () => {
    const store = fresh();
    const tokens = new ActionTokens(store);
    const sent = new SentLog(store);
    const open: ApprovalCard[] = [card()];
    const out: string[] = [];
    let fail = false;
    const channel = {
      id: 'telegram', ready: async () => true,
      send: async (c: ApprovalCard) => { if (fail) throw new Error('down'); out.push(`send ${c.interruptId}`); return '1:1'; },
      notice: async (text: string) => { out.push(`notice ${text}`); },
      settle: async (_ref: string, _label: string | null, text: string) => { out.push(`settle ${text}`); },
    };
    const answers = new ApprovalAnswers({ channel: 'telegram', tokens, enabled: () => true, allowed: () => null, open: async () => null, decide: async () => {}, audit: () => {}, limiter: new RateLimiter({ perMinute: 1, burst: 1, maxKeys: 1 }), tokenMaxMs: 1000, confirmMs: 1000 });
    const warned: string[] = [];
    const d = new ApprovalDispatcher({ channel, answers, tokens, sent, open: async () => open, outcome: async () => 'Approved in ERZA.', allowed: (w) => w !== 'off', maxPending: 5, perWorkflowPerMin: 100, audit: () => {}, warn: (l) => warned.push(l) });
    fail = true;
    await d.sync();
    expect(warned[0]).toContain('down');
    fail = false;
    await d.sync();
    await d.sync();
    expect(out).toEqual(['send i1']);
    open.length = 0;
    await d.sync();
    expect(out).toEqual(['send i1', 'settle Approved in ERZA.']);
    open.push(card({ interruptId: 'i2', workflowId: 'off' }), card({ interruptId: 'i3' }));
    await d.sync();
    expect(out.at(-1)).toBe('send i3');
    expect(out).toHaveLength(3);
  });
});
