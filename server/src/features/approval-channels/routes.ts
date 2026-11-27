import { Hono, type Context } from 'hono';
import type { Audit } from '../../shared/audit.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { SentLog } from './sent-log.ts';
import type { TelegramApi } from '../../shared/telegram-api.ts';
import { CHANNEL } from './telegram-channel.ts';
import type { TelegramLink } from './telegram-link.ts';
import type { ActionTokens } from './tokens.ts';

export interface ChannelRouteDeps { link: TelegramLink; tokens: ActionTokens; sent: SentLog; api: TelegramApi; audit: Audit; enabled: () => boolean; ping: () => void; problem: () => string | null; resume: () => void; here: (c: Context) => boolean; resumeChannel: () => void }

// Only the signed-in person reaches these: no session or tool can connect a chat on its own.
export function channelRoutes({ link, tokens, sent, api, audit, enabled, ping, problem, resume, here, resumeChannel }: ChannelRouteDeps): Hono {
  const app = new Hono();
  const note = (action: string, outcome: string) => audit({ actor: 'person', area: 'approvals', action, detail: '', outcome });
  const botName = async () => (await api.call<{ username?: string }>('getMe', {}).catch(() => null))?.username ?? null;

  app.get('/api/approval-channels', (c) => c.json({ telegram: { ...link.status(), enabled: enabled(), problem: problem() } }));

  app.put('/api/approval-channels/telegram/token', async (c) => {
    if (!here(c)) throw new HttpError('A Telegram bot is connected only on this computer, from the ERZA page.', 403);
    if (link.status().paired) throw new HttpError('Telegram is connected. Unpair it first, then save a new token.', 409);
    const token = link.parseToken((await readBody(c)).token);
    const me = await api.call<{ username?: string }>('getMe', {}, 0, token).catch(() => null);
    if (!me) throw new HttpError('Telegram did not accept that token. Check it and try again.');
    await link.setToken(token);
    resume();
    note('telegram token saved', 'saved');
    return c.json({ bot: me.username ?? null });
  });

  app.post('/api/approval-channels/telegram/pair', async (c) => {
    if (!here(c)) throw new HttpError('A phone is paired to approve commands only on this computer, from the ERZA page.', 403);
    const made = link.startPairing();
    resume();
    note('telegram pairing started', 'code issued');
    return c.json({ ...made, bot: await botName() });
  });

  const close = (all: boolean) => {
    link.unpair();
    tokens.revokeAll();
    sent.clear(CHANNEL);
    if (all) link.forgetToken();
    note(all ? 'telegram disconnected' : 'telegram unpaired', 'tokens revoked');
  };
  app.delete('/api/approval-channels/telegram/pair', (c) => { close(false); return c.json({ ok: true }); });
  app.delete('/api/approval-channels/telegram', (c) => { close(true); return c.json({ ok: true }); });
  app.post('/api/approval-channels/telegram/resend', (c) => { ping(); return c.json({ ok: true }); });
  // Loosening: /pause works from the phone, turning the chat back on only from the page on this computer.
  app.post('/api/approval-channels/telegram/resume', (c) => {
    if (!here(c)) throw new HttpError('Telegram is turned back on only on this computer, from the ERZA page.', 403);
    if (link.paused()) resumeChannel();
    return c.json({ ok: true });
  });
  return app;
}
