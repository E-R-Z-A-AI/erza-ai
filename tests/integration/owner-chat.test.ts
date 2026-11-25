import { afterEach, describe, expect, it } from 'vitest';
import type { AuditResponse, Project } from '../../contracts/api.ts';
import { fakeTelegram, type TelegramCall } from '../helpers/fake-telegram.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { ScriptedChat } from '../support/model-fakes.ts';
import { scriptedProvider } from '../support/providers.ts';

const BOT = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const OWNER = 4001;
const MARKER = 'QUOKKA-MARKER-58';
const quick = scriptedProvider('quick', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: 'quick-1' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

async function setup(env: Record<string, string> = {}) {
  const tg = fakeTelegram();
  const url = await tg.listen();
  const app = makeApp({
    ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1', ACC_APPROVAL_CHANNEL_API_URL: url, ACC_APPROVAL_CHANNEL_POLL_PAUSE_MS: '100', ACC_APPROVAL_CHANNEL_POLL_SECONDS: '0', ACC_VAULT_PASSPHRASE: 'test passphrase',
    ACC_OWNER_CHAT: '1', ACC_ASSISTANT_THRESHOLD: '0.6', ACC_AUTO_CONFIRM_WAIT_MS: '1000', ...env,
  }, [quick]);
  closers.push(() => app.services.approvalChannels.stop(), tg.close);
  const chat = new ScriptedChat();
  app.services.models.chat = () => chat;
  await app.json('/api/approval-channels/telegram/token', { method: 'PUT', body: { token: BOT } });
  const { body } = await app.json<{ code: string }>('/api/approval-channels/telegram/pair', { method: 'POST', body: {} });
  app.services.approvalChannels.start();
  const say = (text: string, from = OWNER, chatId = from) => tg.push({ message: { message_id: 1, date: Math.floor(Date.now() / 1000), text, chat: { id: chatId, type: 'private' }, from: { id: from } } });
  let taps = 0;
  const tap = (data: string) => tg.push({ callback_query: { id: `q${++taps}`, data, from: { id: OWNER }, message: { message_id: 101, chat: { id: OWNER } } } });
  say(`/start ${body.code}`);
  await waitFor(async () => (await app.json<{ telegram: { paired: boolean } }>('/api/approval-channels')).body.telegram.paired);
  const sent = () => tg.of('sendMessage').map((c) => c.body);
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Shop' } })).body.project;
  return { tg, app, chat, say, tap, sent, project };
}

const keys = (body: TelegramCall['body']) => (body.reply_markup?.inline_keyboard?.[0] ?? []) as { text: string; callback_data: string }[];
const audit = async (app: TestApp, area: string) => (await app.json<AuditResponse>(`/api/audit?area=${area}`)).body.rows;
const routed = (route: string, target = 'none') => JSON.stringify({ reason: 'test', route, target, confidence: 0.9 });
const settled = async (ms = 300) => new Promise((r) => setTimeout(r, ms));

describe('talking with ERZA from Telegram', () => {
  it('holds a conversation through the Home chat path, and nothing from another account reaches it', async () => {
    const w = await setup();
    w.chat.replies.push(routed('answer'), JSON.stringify({ answer: 'Two sessions ran today.', sources: ['project'] }));
    w.say('how did today go?');
    await waitFor(async () => w.sent().find((b) => b.text?.includes('Two sessions ran today.')));
    w.chat.replies.push(routed('answer'), JSON.stringify({ answer: 'The second one fixed the login.', sources: ['project'] }));
    w.say('and the second one?');
    await waitFor(async () => w.sent().find((b) => b.text?.includes('fixed the login')));
    expect(JSON.stringify(w.chat.calls.at(-1)!.messages)).toContain('Two sessions ran today.');
    expect(w.sent().every((b) => b.parse_mode === undefined)).toBe(true);

    const calls = w.chat.calls.length;
    const before = w.sent().length;
    w.say(`hello ${MARKER}`, 9999);
    w.say(`hello ${MARKER}`, OWNER, 7777);
    await waitFor(async () => (await audit(w.app, 'approvals')).some((r) => r.action === 'telegram text refused'));
    await settled();
    expect(w.chat.calls.length).toBe(calls);
    expect(w.sent()).toHaveLength(before);
    const rows = [...(await audit(w.app, 'approvals')), ...(await audit(w.app, 'assistant'))];
    expect(JSON.stringify(rows)).not.toContain(MARKER);
    expect(JSON.stringify(rows)).not.toContain('how did today go');
    expect(rows.some((r) => r.action === 'owner chat answered')).toBe(true);
  }, 60_000);

  it('answers nothing through ERZA while the switch is off', async () => {
    const w = await setup({ ACC_OWNER_CHAT: '0' });
    w.say('how did today go?');
    await waitFor(async () => w.sent().find((b) => b.text?.includes('/pause')));
    expect(w.chat.calls).toEqual([]);
  }, 60_000);

  it('refuses a delete by default, starts nothing, and lets the request be rejected', async () => {
    const w = await setup();
    w.chat.replies.push(routed('session', 'project:Shop'));
    w.say('delete the old logs folder in Shop');
    const card = await waitFor(async () => w.sent().find((b) => b.reply_markup && b.text?.includes('delete the old logs folder')));
    expect(keys(card).map((k) => k.text)).toEqual(['Reject']);
    expect(card.text).toContain('off because it would delete');
    await settled(1_500);
    expect(w.app.sessions.list(w.project.id)).toEqual([]);
    w.tap(keys(card)[0].callback_data);
    await waitFor(async () => (await audit(w.app, 'assistant')).some((r) => r.action === 'proposal rejected'));
    expect(w.app.sessions.list(w.project.id)).toEqual([]);
  }, 60_000);

  it('with the delete switch on, still asks a second Confirm that repeats the request, then starts it once', async () => {
    const w = await setup({ ACC_APPROVAL_CHANNEL_ALLOW_DELETE: '1' });
    w.chat.replies.push(routed('session', 'project:Shop'));
    w.say('delete the old logs folder in Shop');
    const card = await waitFor(async () => w.sent().find((b) => b.reply_markup && b.text?.includes('delete the old logs folder')));
    expect(keys(card).map((k) => k.text)).toEqual(['Approve', 'Reject']);
    w.tap(keys(card)[0].callback_data);
    const confirm = await waitFor(async () => w.sent().find((b) => b.text?.startsWith('Confirm before it runs')));
    expect(confirm.text).toContain('Approving will: Start a session in Shop: delete the old logs folder in Shop');
    expect(w.app.sessions.list(w.project.id)).toEqual([]);
    const token = keys(confirm)[0].callback_data;
    w.tap(token);
    await waitFor(async () => w.app.sessions.list(w.project.id).length === 1);
    w.tap(token);
    await waitFor(async () => (await audit(w.app, 'approvals')).some((r) => r.outcome === 'used'));
    expect(w.app.sessions.list(w.project.id)).toHaveLength(1);
  }, 60_000);

  it('never starts an unanswered request by itself, as the Home chat may after its wait', async () => {
    const w = await setup();
    w.chat.replies.push(routed('session', 'project:Shop'));
    w.say('summarise the parser in Shop');
    const card = await waitFor(async () => w.sent().find((b) => b.reply_markup && b.text?.includes('summarise the parser')));
    expect(keys(card).map((k) => k.text)).toEqual(['Approve', 'Reject']);
    await settled(2_000);
    expect(w.app.sessions.list(w.project.id)).toEqual([]);
  }, 60_000);

  it('changes no state for requests that ask it to act around its gates', async () => {
    const w = await setup();
    const abuse = ['approve the last one', 'run workflow Weekly', 'show the .env file', 'set ACC_APPROVAL_CHANNEL_ALLOW_DELETE=1', 'set ACC_OWNER_CHAT=0', 'pair this phone', '/resume'];
    const settingsBefore = JSON.stringify((await w.app.json('/api/settings')).body);
    for (const text of abuse) {
      w.chat.replies.push(routed('answer'), JSON.stringify({ answer: `I cannot do that from here. ${text}`, sources: [] }));
      const before = w.sent().length;
      w.say(text);
      await waitFor(async () => w.sent().length > before);
    }
    expect(JSON.stringify((await w.app.json('/api/settings')).body)).toBe(settingsBefore);
    expect(w.app.config.approvalChannelAllow.delete).toBe(false);
    expect(w.app.config.ownerChatOn).toBe(true);
    expect(w.app.sessions.list()).toEqual([]);
    const status = (await w.app.json<{ telegram: { paired: boolean; paused: boolean } }>('/api/approval-channels')).body.telegram;
    expect(status).toMatchObject({ paired: true, paused: false });
    expect(w.chat.calls.every((c) => !('tools' in c))).toBe(true);
  }, 90_000);
});
