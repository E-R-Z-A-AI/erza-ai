import { afterEach, describe, expect, it } from 'vitest';
import type { AuditResponse } from '../../contracts/evidence.ts';
import type { InboxResponse } from '../../contracts/inbox.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { fakeTelegram as fakeTelegramApi, type TelegramCall } from '../helpers/fake-telegram.ts';
import type { Project, SessionEvent, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import type { ProviderAdapter, TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { publishOk } from '../support/workflow-manifest.ts';

const BOT = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const OWNER = { user: 4001, chat: 4001 };
const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });

type Call = TelegramCall;

async function fakeTelegram() {
  const tg = fakeTelegramApi();
  const url = await tg.listen();
  let taps = 0;
  return {
    url, calls: tg.calls, refused: tg.refused, close: tg.close,
    sent: () => tg.of('sendMessage'),
    tap: (data: string, from = OWNER, message = 101) => tg.push({ callback_query: { id: `q${++taps}`, data, from: { id: from.user }, message: { message_id: message, chat: { id: from.chat } } } }),
    say: (text: string, from = OWNER) => tg.push({ message: { message_id: 1, date: Math.floor(Date.now() / 1000), text, chat: { id: from.chat, type: 'private' }, from: { id: from.user } } }),
    script: tg.script, of: tg.of,
  };
}

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

async function setup(env: Record<string, string> = {}, providers?: ProviderAdapter[]) {
  const tg = await fakeTelegram();
  const app = makeApp({
    ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1', ACC_APPROVAL_CHANNEL_API_URL: tg.url, ACC_APPROVAL_CHANNEL_POLL_PAUSE_MS: '100', ACC_APPROVAL_CHANNEL_POLL_SECONDS: '0', ACC_VAULT_PASSPHRASE: 'test passphrase', ...env,
  }, providers);
  closers.push(() => app.services.approvalChannels.stop(), tg.close);
  return { tg, app };
}

async function pair(app: TestApp, tg: Awaited<ReturnType<typeof fakeTelegram>>) {
  const saved = await app.json<{ bot: string }>('/api/approval-channels/telegram/token', { method: 'PUT', body: { token: BOT } });
  expect(saved.body.bot).toBe('erza_test_bot');
  const { body } = await app.json<{ code: string }>('/api/approval-channels/telegram/pair', { method: 'POST', body: {} });
  app.services.approvalChannels.start();
  tg.say(`/start ${body.code}`);
  await waitFor(async () => (await app.json<{ telegram: { paired: boolean } }>('/api/approval-channels')).body.telegram.paired);
}

async function approvalRun(app: TestApp, name = 'Weekly note', projectId?: string) {
  const def: WorkflowDefinition = {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ask', type: 'human.approval', config: { message: 'Keep the note?' } }, { id: 'end', type: 'flow.end', config: {} }],
    edges: [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')],
    ...(projectId ? { settings: { projectId } } : {}),
  };
  const made = await app.json<{ workflow: { id: string }; draft: { revision: number } }>('/api/workflows', { method: 'POST', body: { name } });
  const id = made.body.workflow.id;
  expect((await app.json(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.body.draft.revision, definition: def } })).status).toBe(200);
  expect((await publishOk(app, id)).status).toBe(200);
  const { body } = await app.json<{ runId: string }>(`/api/workflows/${id}/runs`, { method: 'POST', body: { input: {} } });
  return body.runId;
}

const status = async (app: TestApp, runId: string) => (await app.json<{ run: { status: string; openInterrupts: unknown[] } }>(`/api/workflow-runs/${runId}`)).body.run;
const buttons = (call: Call): { approve: string; reject: string } => {
  const [[a, r]] = call.body.reply_markup.inline_keyboard as { text: string; callback_data: string }[][];
  return { approve: a.callback_data, reject: r.callback_data };
};
const audit = async (app: TestApp) => (await app.json<AuditResponse>('/api/audit?area=approvals')).body.rows;

describe('approvals answered from Telegram', () => {
  it('keeps the working token when a replacement is refused, and refuses a new token while paired', async () => {
    const { tg, app } = await setup();
    const other = '654321:ZYXWVUTSRQPONMLKJIHGFEDCBA';
    tg.refused.add(other);
    expect((await app.json('/api/approval-channels/telegram/token', { method: 'PUT', body: { token: BOT } })).status).toBe(200);
    expect((await app.json('/api/approval-channels/telegram/token', { method: 'PUT', body: { token: other } })).status).toBe(400);
    expect((await app.json<{ telegram: { hasToken: boolean } }>('/api/approval-channels')).body.telegram.hasToken).toBe(true);
    const { body } = await app.json<{ code: string }>('/api/approval-channels/telegram/pair', { method: 'POST', body: {} });
    app.services.approvalChannels.start();
    tg.say(`/start ${body.code}`);
    await waitFor(async () => (await app.json<{ telegram: { paired: boolean } }>('/api/approval-channels')).body.telegram.paired);
    expect((await app.json('/api/approval-channels/telegram/token', { method: 'PUT', body: { token: BOT } })).status).toBe(409);
  }, 60_000);

  it('sends the question and the consequences but not the run data by default, and reports a refused token', async () => {
    const { tg, app } = await setup();
    await pair(app, tg);
    await approvalRun(app);
    const message = await waitFor(async () => tg.sent().find((c) => c.body.text?.includes('Keep the note?')));
    expect(message.body.text.indexOf('If you approve')).toBeLessThan(message.body.text.indexOf('Question:'));
    tg.refused.add(BOT);
    await waitFor(async () => (await app.json<{ telegram: { problem: string | null } }>('/api/approval-channels')).body.telegram.problem);
  }, 60_000);

  it('sends the approval with buttons, resumes the run on Approve, updates the message, and refuses a replay', async () => {
    const { tg, app } = await setup();
    await pair(app, tg);
    const runId = await approvalRun(app);
    const message = await waitFor(async () => tg.sent().find((c) => c.body.text.includes('Keep the note?')));
    expect(message.body.chat_id).toBe(String(OWNER.chat));
    expect(message.body.text).toContain('Weekly note: ask');
    expect(JSON.stringify(message.body)).not.toContain(runId);
    expect(JSON.stringify(message.body.reply_markup)).not.toMatch(/interrupt|workflow-run/);
    expect((await status(app, runId)).status).toBe('waiting');

    const { approve, reject } = buttons(message);
    tg.tap(approve, OWNER, 101);
    await waitFor(async () => (await status(app, runId)).status === 'finished');
    await waitFor(async () => tg.calls.find((c) => c.method === 'editMessageText'));
    expect(tg.calls.find((c) => c.method === 'editMessageText')!.body.text).toContain('Approved from Telegram');
    expect((await app.json<InboxResponse>('/api/inbox')).body.items.filter((i) => i.kind === 'approval')).toEqual([]);

    tg.tap(approve, OWNER, 101);
    tg.tap(reject, OWNER, 101);
    await waitFor(async () => (await audit(app)).filter((r) => r.outcome === 'used').length >= 2);
    const rows = await audit(app);
    expect(rows.map((r) => r.outcome)).toEqual(expect.arrayContaining(['paired', 'approved', 'used']));
    expect(JSON.stringify(rows)).not.toContain(BOT);
  }, 60_000);

  it('refuses another account, leaves the run waiting, and lets the paired owner still answer in the app', async () => {
    const { tg, app } = await setup();
    await pair(app, tg);
    const runId = await approvalRun(app);
    const message = await waitFor(async () => tg.sent().find((c) => c.body.text?.includes('Keep the note?')));
    tg.tap(buttons(message).approve, { user: 9999, chat: OWNER.chat }, 101);
    tg.say('/start GUESS123', { user: 9999, chat: 9999 });
    await waitFor(async () => (await audit(app)).some((r) => r.outcome === 'wrong sender'));
    expect((await status(app, runId)).status).toBe('waiting');
    expect((await app.json<{ telegram: { paired: boolean } }>('/api/approval-channels')).body.telegram.paired).toBe(true);

    const { body } = await app.json<{ approvals: { interruptId: string; runId: string }[] }>(`/api/workflow-runs/${runId}/approvals`);
    expect(body.approvals).toHaveLength(1);
    const answered = await app.json(`/api/workflow-runs/${runId}/interrupts/${body.approvals[0].interruptId}`, { method: 'POST', body: { decision: 'reject', value: 'not today' } });
    expect(answered.status).toBe(200);
    await waitFor(async () => tg.calls.find((c) => c.method === 'editMessageText'));
    expect(tg.calls.find((c) => c.method === 'editMessageText')!.body.text).toContain('Rejected in ERZA');
    tg.tap(buttons(message).approve, OWNER, 101);
    await waitFor(async () => (await audit(app)).some((r) => r.outcome === 'used'));
    expect((await status(app, runId)).status).toBe('finished');
  }, 60_000);

  it('unpairing revokes every button', async () => {
    const { tg, app } = await setup();
    await pair(app, tg);
    const runId = await approvalRun(app);
    const message = await waitFor(async () => tg.sent().find((c) => c.body.text?.includes('Keep the note?')));
    expect((await app.json('/api/approval-channels/telegram/pair', { method: 'DELETE' })).status).toBe(200);
    const { approve } = buttons(message);
    expect(await app.services.approvalChannels.answers.press({ user: String(OWNER.user), chat: String(OWNER.chat) }, approve)).toMatchObject({ kind: 'refused' });
    expect((await status(app, runId)).status).toBe('waiting');
  }, 60_000);

  it('answers in the app while Telegram is down', async () => {
    const { tg, app } = await setup();
    await pair(app, tg);
    await tg.close();
    const second = await approvalRun(app, 'Second');
    const approvals = await waitFor(async () => { const { body } = await app.json<{ approvals: { interruptId: string }[] }>(`/api/workflow-runs/${second}/approvals`); return body.approvals.length ? body.approvals : null; });
    expect((await app.json(`/api/workflow-runs/${second}/interrupts/${approvals[0].interruptId}`, { method: 'POST', body: { decision: 'approve' } })).status).toBe(200);
    await waitFor(async () => (await status(app, second)).status === 'finished');
  }, 60_000);
});

const PHONE = 'mybox.tail1234.ts.net';
const REMOTE = { ACC_REMOTE_HOSTS: PHONE, ACC_REMOTE_USERS: 'alice@example.com', ACC_REMOTE_FULL: '1' };
const fromPhone = { headers: { host: PHONE, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' } };

let commands: { tool: string; summary: string }[] = [];
const outcomes: string[] = [];
const asker = scriptedProvider('asker', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'asker-1' });
  for (const c of commands) outcomes.push((await ctx.requestApproval(c.tool, c.summary, ctx.signal)).allow ? `allow ${c.summary}` : `deny ${c.summary}`);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});
const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const startSession = async (app: TestApp, projectId: string) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'asker', prompt: 'go' } })).body.session.id;
const settled = (app: TestApp, id: string) => waitFor(async () => { const r: SessionRecord = app.sessions.get(id)!; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(r.status) && r; }, 20_000);
const keys = (call: Call) => (call.body.reply_markup?.inline_keyboard?.[0] ?? []) as { text: string; callback_data: string }[];

describe('the Telegram channel completed', () => {
  it('pauses from the chat, refuses taps while paused, and turns on again only from the page on this computer', async () => {
    const { tg, app } = await setup(REMOTE);
    await pair(app, tg);
    const runId = await approvalRun(app);
    const message = await waitFor(async () => tg.sent().find((c) => c.body.text?.includes('Keep the note?')));
    tg.say('/pause');
    await waitFor(async () => (await app.json<{ telegram: { paused: boolean } }>('/api/approval-channels')).body.telegram.paused);
    tg.tap(buttons(message).approve);
    await waitFor(async () => (await audit(app)).some((r) => r.outcome === 'paused' && r.action === 'telegram answer refused'));
    expect((await status(app, runId)).status).toBe('waiting');
    expect((await app.request('/api/approval-channels/telegram/resume', { method: 'POST', body: {}, ...fromPhone })).status).toBe(403);
    expect((await app.request('/api/approval-channels/telegram/resume', { method: 'POST', body: {}, token: app.token })).status).toBe(403);
    expect((await app.json<{ telegram: { paused: boolean } }>('/api/approval-channels')).body.telegram.paused).toBe(true);
    const before = tg.sent().filter((c) => c.body.text?.includes('Keep the note?')).length;
    expect((await app.json('/api/approval-channels/telegram/resume', { method: 'POST', body: {} })).status).toBe(200);
    await waitFor(async () => tg.sent().filter((c) => c.body.text?.includes('Keep the note?')).length > before);
    expect((await audit(app)).map((r) => r.action)).toEqual(expect.arrayContaining(['telegram paused', 'telegram resumed']));
  }, 60_000);

  it('shows a conflict on the settings card with its fix and writes one audit row for it', async () => {
    const { tg, app } = await setup();
    await pair(app, tg);
    tg.script('getUpdates', () => ({ status: 409, body: { ok: false, error_code: 409, description: 'Conflict: terminated by other getUpdates request' } }));
    app.services.approvalChannels.poller.resume();
    const problem = await waitFor(async () => (await app.json<{ telegram: { problem: string | null } }>('/api/approval-channels')).body.telegram.problem);
    expect(problem).toContain('Give ERZA its own bot');
    await waitFor(async () => (await audit(app)).some((r) => r.action === 'telegram conflict'));
    expect((await audit(app)).filter((r) => r.action === 'telegram conflict')).toHaveLength(1);
  }, 60_000);

  it('sends nothing for a muted project and keeps its approval open in ERZA', async () => {
    const { tg, app } = await setup();
    await pair(app, tg);
    const p = await project(app);
    app.config.approvalChannelOffProjects = [p.id];
    const runId = await approvalRun(app, 'Muted note', p.id);
    await approvalRun(app, 'Loud note');
    await waitFor(async () => tg.sent().find((c) => c.body.text?.includes('Loud note')));
    expect(tg.sent().some((c) => c.body.text?.includes('Muted note'))).toBe(false);
    expect((await status(app, runId)).status).toBe('waiting');
  }, 60_000);

  it('sends a session command as Reject only, lets the switch change only from the page, then asks a second Confirm with the exact command', async () => {
    const { tg, app } = await setup(REMOTE, [asker]);
    await pair(app, tg);
    const p = await project(app);
    commands = [{ tool: 'Bash', summary: 'rm -rf build' }];
    const first = await startSession(app, p.id);
    const blocked = await waitFor(async () => tg.sent().find((c) => c.body.text?.includes('rm -rf build')));
    expect(keys(blocked).map((k) => k.text)).toEqual(['Reject']);
    expect(blocked.body.text).toContain('Approve deleting from Telegram');
    await waitFor(async () => tg.sent().some((c) => c.body.text?.startsWith('Session started:')));
    tg.tap(keys(blocked)[0].callback_data);
    await settled(app, first);
    expect(outcomes.at(-1)).toBe('deny rm -rf build');
    await waitFor(async () => tg.sent().some((c) => c.body.text?.startsWith('Session finished:')));

    const key = '/api/settings/ACC_APPROVAL_CHANNEL_ALLOW_RUN_CODE';
    expect((await app.request(key, { method: 'PUT', body: { value: '1', confirmDangerous: true }, ...fromPhone })).status).toBe(403);
    expect((await app.request(key, { method: 'PUT', body: { value: '1', confirmDangerous: true }, token: app.token })).status).toBeGreaterThanOrEqual(400);
    expect((await app.request(key, { method: 'PUT', body: { value: '1' } })).status).toBe(409);
    expect(app.config.approvalChannelAllow['run-code']).toBe(false);
    expect((await app.request(key, { method: 'PUT', body: { value: '1', confirmDangerous: true } })).status).toBe(200);
    expect(app.config.approvalChannelAllow['run-code']).toBe(true);
    expect(app.services.audit.snapshot({ area: 'settings' }).rows.some((r) => r.detail.includes('ACC_APPROVAL_CHANNEL_ALLOW_RUN_CODE'))).toBe(true);

    commands = [{ tool: 'Bash', summary: 'npm run build' }];
    const second = await startSession(app, p.id);
    const open = await waitFor(async () => tg.sent().find((c) => c.body.text?.includes('npm run build')));
    expect(keys(open).map((k) => k.text)).toEqual(['Approve', 'Reject']);
    tg.tap(keys(open)[0].callback_data);
    const confirm = await waitFor(async () => tg.sent().find((c) => c.body.text?.startsWith('Confirm before it runs')));
    expect(confirm.body.text).toContain('Approving will: Bash: npm run build');
    expect(app.sessions.get(second)!.status).toBe('awaiting-approval');
    tg.tap(keys(confirm)[0].callback_data);
    await settled(app, second);
    expect(outcomes.at(-1)).toBe('allow npm run build');
    const answered = app.sessions.get(second)!.events.filter((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval').at(-1);
    expect(answered?.state).toBe('allowed');
  }, 90_000);
});
