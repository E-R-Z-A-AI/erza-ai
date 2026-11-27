import { afterEach, describe, expect, it } from 'vitest';
import type { Project, SessionEvent, SessionRecord } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { fakeTelegram as fakeTelegramApi } from '../helpers/fake-telegram.ts';

let script: { tool: string; summary: string; command?: string }[] = [];
const asker = scriptedProvider('asker', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'asker-1' });
  for (const s of script) { await ctx.requestApproval(s.tool, s.summary, ctx.signal, undefined, s.command ? { command: s.command } : undefined); if (ctx.signal.aborted) return; }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', label: 'Default', note: 'Scripted.' }] });

const PHONE = 'mybox.tail1234.ts.net';
const REMOTE = { ACC_REMOTE_HOSTS: PHONE, ACC_REMOTE_USERS: 'alice@example.com', ACC_REMOTE_FULL: '1' };
const fromPhone = { headers: { host: PHONE, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' } };
type Approval = Extract<SessionEvent, { kind: 'approval' }>;
const approvals = (r: SessionRecord) => r.events.filter((e): e is Approval => e.kind === 'approval');
const pendings = (app: TestApp, id: string, n: number) => waitFor(async () => { const p = approvals(app.sessions.get(id)!).filter((e) => e.state === 'pending'); return p.length >= n && p; }, 20_000);
const newProject = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const workflowSession = (app: TestApp, projectId: string) => app.sessions.create(app.registry.get(projectId)!, 'asker', 'go', 'default', { unattended: true, origin: 'workflow', actor: 'app', approvalWaitMs: 60_000 }).id;
const turnOn = (app: TestApp, id: string) => app.json(`/api/projects/${id}`, { method: 'PATCH', body: { unattendedWait: true, confirmDangerous: true } });

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

describe('AC-S40: who may switch unattendedWait', () => {
  it('only the page on this computer, with a confirm, and every change is audited', async () => {
    const app = makeApp(REMOTE, [asker]);
    const p = await newProject(app);
    const body = { unattendedWait: true, confirmDangerous: true };
    expect((await app.request(`/api/projects/${p.id}`, { method: 'PATCH', body, ...fromPhone })).status).toBe(403);
    expect((await app.request(`/api/projects/${p.id}`, { method: 'PATCH', body, token: app.token })).status).toBe(403);
    expect((await app.request(`/api/projects/${p.id}`, { method: 'PATCH', body: { unattendedWait: true } })).status).toBe(409);
    expect(app.registry.get(p.id)!.unattendedWait).toBeUndefined();
    expect((await turnOn(app, p.id)).status).toBe(200);
    expect(app.registry.get(p.id)!.unattendedWait).toBe(true);
    expect((await app.request(`/api/projects/${p.id}`, { method: 'PATCH', body: { unattendedWait: false }, token: app.token })).status).toBe(403);
    expect((await app.request(`/api/projects/${p.id}`, { method: 'PATCH', body: { unattendedWait: 'yes' } })).status).toBe(400);
    expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { unattendedWait: false } })).status).toBe(200);
    const rows = app.services.audit.snapshot({ area: 'approvals', projectId: p.id }).rows.filter((r) => r.action === 'unattended wait switched').reverse();
    expect(rows.map((r) => [r.actor, r.outcome])).toEqual([['person', 'on'], ['person', 'off']]);
  });
});

describe('AC-S41: waiting allows nothing by itself', () => {
  it('no tier policy, command rule or trusted project answers a request of an unattended run; only the person does', async () => {
    const app = makeApp({}, [asker]);
    const p = await newProject(app);
    expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { shell: 'allow-logged', write: 'allow-logged' }, trustedScripts: true } })).status).toBe(200);
    expect((await app.json(`/api/projects/${p.id}/command-rules`, { method: 'POST', body: { pattern: 'npm test' } })).status).toBeLessThan(300);
    expect((await turnOn(app, p.id)).status).toBe(200);
    script = [{ tool: 'Bash', summary: 'npm test', command: 'npm test' }, { tool: 'Edit', summary: 'notes.md' }];
    const id = workflowSession(app, p.id);
    const [first] = await pendings(app, id, 1);
    expect(first.tool).toBe('Bash');
    app.sessions.decide(id, first.approvalId, 'allow');
    const second = await waitFor(async () => approvals(app.sessions.get(id)!).find((e) => e.tool === 'Edit'));
    expect(second.state).toBe('pending');
    expect(approvals(app.sessions.get(id)!).filter((e) => e.state === 'allowed').map((e) => e.decidedBy ?? 'person')).toEqual(['person']);
    app.sessions.cancel(id, 'person');
  });

  it('a risky kind sent to Telegram is Reject only unless enabled per kind, and a flagged command is not allowed from a phone', async () => {
    const tg = fakeTelegramApi();
    const url = await tg.listen();
    const app = makeApp({ ...REMOTE, ACC_REMOTE_FULL: '0', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1', ACC_APPROVAL_CHANNEL_API_URL: url, ACC_APPROVAL_CHANNEL_POLL_PAUSE_MS: '100', ACC_APPROVAL_CHANNEL_POLL_SECONDS: '0', ACC_VAULT_PASSPHRASE: 'test passphrase' }, [asker]);
    closers.push(() => app.services.approvalChannels.stop(), tg.close);
    await app.json('/api/approval-channels/telegram/token', { method: 'PUT', body: { token: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ' } });
    const { body } = await app.json<{ code: string }>('/api/approval-channels/telegram/pair', { method: 'POST', body: {} });
    app.services.approvalChannels.start();
    tg.push({ message: { message_id: 1, date: Math.floor(Date.now() / 1000), text: `/start ${body.code}`, chat: { id: 4001, type: 'private' }, from: { id: 4001 } } });
    await waitFor(async () => (await app.json<{ telegram: { paired: boolean } }>('/api/approval-channels')).body.telegram.paired);
    const p = await newProject(app);
    expect((await turnOn(app, p.id)).status).toBe(200);
    script = [{ tool: 'Bash', summary: 'rm -rf build', command: 'rm -rf build' }];
    const id = workflowSession(app, p.id);
    const [ask] = await pendings(app, id, 1);
    const sent = await waitFor(async () => tg.of('sendMessage').find((c) => c.body.text?.includes('rm -rf build')));
    expect((sent.body.reply_markup?.inline_keyboard?.[0] ?? []).map((k: { text: string }) => k.text)).toEqual(['Reject']);
    expect(app.config.approvalChannelAllow['run-code']).toBe(false);
    expect(ask.danger).toBeTruthy();
    expect((await app.request(`/api/sessions/${id}/approvals/${ask.approvalId}`, { method: 'POST', body: { decision: 'allow' }, ...fromPhone })).status).toBe(403);
    expect(approvals(app.sessions.get(id)!).some((e) => e.state === 'allowed')).toBe(false);
    app.sessions.cancel(id, 'person');
  }, 60_000);
});
