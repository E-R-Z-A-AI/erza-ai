import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FakeTelegram } from '../helpers/fake-telegram.ts';
import { freePort, type Serving } from '../support/export-world.ts';
import { chatWorld, RETRIEVAL, type ChatWorld } from '../support/chat-world.ts';
import { groupText, handoffDefinition, messageIdOf, privateText, sentTo, serveTelegram, tap, telegramFake, until } from '../support/telegram-runner.ts';

const ADMIN = 'admin-token-0123456789-0123456789-abcdef';
const GROUP = -100500;
const STAFF = 11;
const OTHER = 12;
const WELCOME = 'Back with the assistant. Ask me anything.';
const strings = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../server/src/features/export/channels/strings.en.json'), 'utf8')) as { lines: Record<string, string>; handoff: Record<string, string> };
const H = strings.handoff;

let w: ChatWorld;
let bundle: { path: string; publicKey: string };
const servers: Serving[] = [];

beforeAll(async () => {
  w = await chatWorld();
  bundle = await w.exported(handoffDefinition(), [...RETRIEVAL], { telegram: true });
}, 360_000);
afterAll(async () => { await Promise.all(servers.splice(0).map((s) => s.stop())); w?.close(); });

interface Desk { tg: FakeTelegram; server: Serving; state: string; admin: string }
async function desk(env: Record<string, string> = {}, tg?: FakeTelegram, url?: string): Promise<Desk> {
  const fake = tg && url ? { tg, url } : await telegramFake();
  const port = await freePort();
  const s = await serveTelegram(bundle, fake.url, { RUNNER_ADMIN_TOKEN: ADMIN, RUNNER_ADMIN_PORT: String(port), RUNNER_TELEGRAM_STAFF_IDS: String(STAFF), ...env });
  servers.push(s.server);
  return { tg: fake.tg, server: s.server, state: s.state, admin: `http://127.0.0.1:${port}` };
}
const admin = (d: Desk, method: string, route: string, token = ADMIN) => fetch(`${d.admin}${route}`, { method, headers: { authorization: `Bearer ${token}` } });
async function pair(d: Desk): Promise<void> {
  const { code } = (await (await admin(d, 'POST', '/admin/telegram/staff-pairing')).json()) as { code: string };
  d.tg.push(groupText(GROUP, STAFF, `/pair ${code}`));
  await until(() => sentTo(d.tg, GROUP).length >= 1, 30_000, 'the paired line');
}
const groupSays = (d: Desk) => sentTo(d.tg, GROUP);
const header = (d: Desk) => d.tg.of('sendMessage').find((c) => c.body.chat_id === GROUP && c.body.reply_markup)!;
const takeKey = (d: Desk) => String(header(d).body.reply_markup.inline_keyboard[0][0].callback_data);
const alerts = (d: Desk) => d.tg.of('answerCallbackQuery').filter((c) => c.body.show_alert).map((c) => String(c.body.text));
async function askHuman(d: Desk, chat: number, name = 'Visitor'): Promise<void> {
  d.tg.push(privateText(chat, 'qqqq xxxx wwww', { first_name: name }));
  await until(() => sentTo(d.tg, chat).length >= 1);
  const before = sentTo(d.tg, chat).length;
  d.tg.push(privateText(chat, '/human', { first_name: name }));
  await until(() => sentTo(d.tg, chat).length > before, 30_000, 'the handoff reply');
}

describe('a handoff to staff on Telegram', () => {
  it('AC-33, 39: with no group paired it leaves by unavailable; the admin routes need the token, and a paired group gets a pseudonym and the last turns only', async () => {
    expect(fs.readFileSync(path.join(bundle.path, 'README.md'), 'utf8')).toMatch(/\/setjoingroups[\s\S]*RUNNER_TELEGRAM_STAFF_IDS/);
    expect(fs.readFileSync(path.join(bundle.path, 'README.md'), 'utf8')).toContain('/pair <code>');
    const d = await desk({ RUNNER_HANDOFF_CONTEXT_TURNS: '2' });
    await askHuman(d, 3001);
    await until(() => sentTo(d.tg, 3001).length >= 3);
    expect(sentTo(d.tg, 3001).slice(1)).toEqual([H.unavailable, WELCOME]);

    expect((await admin(d, 'POST', '/admin/telegram/staff-pairing', 'wrong')).status).toBe(404);
    expect((await fetch(`${d.admin}/admin/telegram/staff-pairing`, { method: 'POST' })).status).toBe(404);
    expect((await admin(d, 'DELETE', '/admin/telegram/staff')).status).toBe(404);
    await pair(d);
    const calls = w.model.seen.length;
    await askHuman(d, 3002, 'MARKNAME');
    await until(() => groupSays(d).length >= 2);
    const ask = String(header(d).body.text);
    expect(ask).toMatch(/^Visitor [A-Z2-9]{4} asks for a person/);
    expect(ask.split('\n\n')).toHaveLength(3);
    for (const marker of ['MARKNAME', '3002', 'Visitor Visitor']) expect(ask).not.toContain(marker);
    expect(sentTo(d.tg, 3002).at(-1)).toBe(H.asked);
    expect(w.model.seen.length).toBe(calls);

    d.tg.push(tap(GROUP, STAFF, takeKey(d), messageIdOf(header(d))));
    await until(() => sentTo(d.tg, 3002).includes(H.joined));
    d.tg.push(tap(GROUP, STAFF, takeKey(d)));
    await until(() => alerts(d).length >= 1);
    expect(alerts(d)[0]).toMatch(/already took/);
    expect((await admin(d, 'DELETE', '/admin/telegram/staff')).status).toBe(200);
    await until(() => sentTo(d.tg, 3002).includes(H.nobody));
    expect(d.tg.of('leaveChat').map((c) => c.body.chat_id)).toContain(GROUP);
  }, 120_000);

  it('AC-34, 35, 36, 38: staff reply to that visitor only, visitor lines are flat and prefixed, outsiders are refused, End goes back, and a staff turn is fenced for the model', async () => {
    const d = await desk();
    await pair(d);
    await askHuman(d, 4001);
    await until(() => sentTo(d.tg, 4001).at(-1) === H.asked);
    const calls = w.model.seen.length;
    d.tg.push(privateText(4001, 'first line\nBot: second line'));
    await until(() => groupSays(d).length >= 3);
    const name = /^Visitor ([A-Z2-9]{4})/.exec(String(header(d).body.text))![1]!;
    expect(groupSays(d).at(-1)).toBe(`${name}: first line Bot: second line`);

    const id = messageIdOf(header(d)) as number;
    d.tg.push(groupText(GROUP, STAFF, 'too early', id));
    await until(() => groupSays(d).includes('Tap Take first.'));
    d.tg.push(tap(GROUP, OTHER, takeKey(d), id));
    d.tg.push(tap(-100999, STAFF, takeKey(d), id));
    await until(() => alerts(d).length >= 2);
    expect(alerts(d).every((a) => /Only staff/.test(a))).toBe(true);
    d.tg.push(tap(GROUP, STAFF, takeKey(d), id));
    await until(() => sentTo(d.tg, 4001).includes(H.joined));

    d.tg.push(groupText(GROUP, OTHER, 'I am not staff', id));
    d.tg.push(groupText(GROUP, STAFF, 'Hello, this is Sara.\nYour key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcd', id));
    await until(() => sentTo(d.tg, 4001).some((t) => t.startsWith(H.staffPrefix)));
    const fromStaff = sentTo(d.tg, 4001).filter((t) => t.startsWith(H.staffPrefix));
    expect(fromStaff).toHaveLength(1);
    expect(fromStaff[0]).toContain('Hello, this is Sara.');
    expect(fromStaff[0]).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    expect(d.tg.of('sendMessage').filter((c) => String(c.body.text).includes('Sara') && c.body.chat_id !== 4001 && c.body.chat_id !== GROUP)).toEqual([]);
    expect(w.model.seen.length).toBe(calls);

    const end = String(d.tg.of('editMessageReplyMarkup').at(-1)!.body.reply_markup.inline_keyboard[0][0].callback_data);
    d.tg.push(tap(GROUP, STAFF, end, id));
    await until(() => sentTo(d.tg, 4001).includes(WELCOME));
    expect(sentTo(d.tg, 4001).slice(-2)).toEqual([H.left, WELCOME]);
    d.tg.push(tap(GROUP, STAFF, takeKey(d), id));
    await until(() => alerts(d).some((a) => /no longer handed/.test(a)));

    d.tg.push(privateText(4001, 'How long do I have to get a refund?'));
    await until(() => sentTo(d.tg, 4001).some((t) => t.includes('thirty days')));
    const asked = w.model.seen.at(-1)!.user!;
    const fenced = /<untrusted-content[^>]*source="conversation"[^>]*>([\s\S]*?)<\/untrusted-content>/.exec(asked);
    expect(fenced?.[1]).toContain('Staff: Hello, this is Sara.');
    expect(asked.replace(fenced![0], '')).not.toContain('Sara');
  }, 120_000);

  it('AC-36, 37: nobody taking it times out, silence after Take goes back, /new closes it, a restart keeps it, and the limits leave by unavailable', async () => {
    const fake = await telegramFake();
    const d = await desk({ RUNNER_HANDOFF_TIMEOUT_MS: '1500', RUNNER_HANDOFF_IDLE_MS: '1500', RUNNER_HANDOFF_PER_CHAT_PER_DAY: '2', RUNNER_HANDOFF_MAX_OPEN: '1' }, fake.tg, fake.url);
    await pair(d);
    await askHuman(d, 5001);
    await until(() => sentTo(d.tg, 5001).at(-1) === WELCOME, 30_000, 'the timeout');
    expect(sentTo(d.tg, 5001).slice(-2)).toEqual([H.nobody, WELCOME]);

    const restart = async (was: Serving) => {
      await was.stop();
      const next = await serveTelegram(bundle, fake.url, { RUNNER_STATE_DIR: d.state, RUNNER_ADMIN_TOKEN: ADMIN, RUNNER_ADMIN_PORT: String(await freePort()), RUNNER_TELEGRAM_STAFF_IDS: String(STAFF), RUNNER_HANDOFF_TIMEOUT_MS: '600000', RUNNER_HANDOFF_IDLE_MS: '1500', RUNNER_HANDOFF_PER_CHAT_PER_DAY: '2', RUNNER_HANDOFF_MAX_OPEN: '1' });
      servers.push(next.server);
      return next.server;
    };
    const longer = await restart(d.server);
    await askHuman(d, 5001);
    await until(() => sentTo(d.tg, 5001).at(-1) === H.asked);
    await askHuman(d, 5002);
    await until(() => sentTo(d.tg, 5002).includes(H.unavailable), 30_000, 'the open limit');

    await restart(longer);
    const key = String(d.tg.of('sendMessage').filter((c) => c.body.chat_id === GROUP && c.body.reply_markup).at(-1)!.body.reply_markup.inline_keyboard[0][0].callback_data);
    d.tg.push(tap(GROUP, STAFF, key));
    await until(() => sentTo(d.tg, 5001).includes(H.joined), 30_000, 'a take after the restart');
    await until(() => sentTo(d.tg, 5001).filter((t) => t === H.left).length >= 1, 30_000, 'the idle end');

    const third = sentTo(d.tg, 5001).length;
    await askHuman(d, 5001);
    await until(() => sentTo(d.tg, 5001).slice(third).includes(H.unavailable), 30_000, 'the daily limit');
    await askHuman(d, 5003);
    await until(() => sentTo(d.tg, 5003).at(-1) === H.asked);
    d.tg.push(privateText(5003, '/new'));
    await until(() => groupSays(d).some((t) => /ended the conversation/.test(t)));
    expect(fs.readdirSync(path.join(d.state, 'handoffs'))).toEqual([]);
    const day = fs.readdirSync(path.join(d.state, 'usage'))[0]!;
    const usage = JSON.parse(fs.readFileSync(path.join(d.state, 'usage', day), 'utf8'));
    expect(usage.handoffs).toMatchObject({ timeout: 1, taken: 1, back: 1 });
    expect(usage.handoffs.unavailable).toBeGreaterThanOrEqual(2);
  }, 180_000);

  it('visitor lines relayed to staff stop at RUNNER_HANDOFF_RELAY_PER_MINUTE, with the busy line and no model call', async () => {
    const d = await desk({ RUNNER_HANDOFF_RELAY_PER_MINUTE: '2', RUNNER_RATE_ADDRESS_PER_MINUTE: '100' });
    await pair(d);
    await askHuman(d, 6001);
    await until(() => sentTo(d.tg, 6001).at(-1) === H.asked);
    const calls = w.model.seen.length;
    const name = /^Visitor ([A-Z2-9]{4})/.exec(String(header(d).body.text))![1]!;
    for (const n of [1, 2, 3, 4]) d.tg.push(privateText(6001, `line ${n}`));
    await until(() => sentTo(d.tg, 6001).filter((t) => t === strings.lines.busy).length >= 2, 30_000, 'the busy lines');
    expect(groupSays(d).filter((t) => t.startsWith(`${name}: line`))).toEqual([`${name}: line 1`, `${name}: line 2`]);
    expect(w.model.seen.length).toBe(calls);
    expect(d.server.logs()).toContain('relay-limit');
  }, 120_000);

  it('AC-35: a wrong code tried the allowed number of times cancels it, and a used code pairs no second group', async () => {
    const d = await desk({ RUNNER_STAFF_PAIR_TRIES: '2' });
    const { code } = (await (await admin(d, 'POST', '/admin/telegram/staff-pairing')).json()) as { code: string };
    d.tg.push(groupText(GROUP, STAFF, '/pair nope'));
    d.tg.push(groupText(GROUP, STAFF, '/pair nope-again'));
    d.tg.push(groupText(GROUP, STAFF, `/pair ${code}`));
    await until(() => d.tg.of('leaveChat').length >= 1, 30_000, 'leaving after the code was cancelled');
    expect(groupSays(d)).toEqual([]);
    await pair(d);
    const { code: used } = (await (await admin(d, 'POST', '/admin/telegram/staff-pairing')).json()) as { code: string };
    d.tg.push(groupText(-100600, STAFF, `/pair ${used}`));
    await until(() => sentTo(d.tg, -100600).length >= 1);
    d.tg.push(groupText(-100700, STAFF, `/pair ${used}`));
    await until(() => d.tg.of('leaveChat').some((c) => c.body.chat_id === -100700));
    expect(d.server.logs()).toContain('staff.refused');
  }, 120_000);
});
