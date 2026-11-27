import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { viaRemote } from '../../shared/remote.ts';
import { browserCookie, DEVICE_PAIRING_ROUTE, REVOKE_ROUTE, PAIR_PAGE, PAIRING_ROUTE, byPersonHere, viaTokenFile } from '../../shared/security.ts';
import type { BrowserAuth, DevicePairing } from './pairing.ts';

export function authRoutes(auth: BrowserAuth, config: Config, open: (url: string) => void, audit: Audit): Hono {
  const app = new Hono();
  app.post(PAIRING_ROUTE, (c) => {
    const code = auth.issueCode();
    if (!viaTokenFile(c)) return c.json(code);
    open(`http://127.0.0.1:${config.port}${PAIR_PAGE}?code=${code.code}`);
    return c.json({ opened: true, expiresInSeconds: code.expiresInSeconds });
  });
  app.post(DEVICE_PAIRING_ROUTE, (c) => {
    if (viaRemote(c, config)) throw new HttpError('A remote device cannot pair another device. Do it on the computer itself.', 403);
    const host = config.remoteHosts[0];
    if (!host) throw new HttpError('Phone access is off: set ACC_REMOTE_HOSTS first.', 409);
    const code = auth.issueCode('remote');
    return c.json({ ...code, url: `https://${host}${PAIR_PAGE}?code=${code.code}` } satisfies DevicePairing);
  });
  app.post(REVOKE_ROUTE, (c) => {
    if (!byPersonHere(c, config)) throw new HttpError('Paired devices are signed out only on this computer, from the ERZA page.', 403);
    const signedOut = auth.revokeAll();
    audit({ actor: 'person', area: 'access', action: 'paired devices signed out', detail: `${signedOut} browser session(s) ended, this one included`, outcome: 'revoked' });
    return c.json({ signedOut });
  });
  app.get(PAIR_PAGE, (c) => {
    const remote = viaRemote(c, config);
    const session = auth.redeem(c.req.query('code'), remote ? 'remote' : 'local');
    if (!session) return c.html('<!doctype html><meta charset="utf-8"><title>ERZA</title><p>This pairing link is used up, expired or for another place. Run <code>erza open</code> for a new one.</p>', 403);
    setCookie(c, browserCookie(config.port), session.value, { httpOnly: true, sameSite: 'Strict', path: '/', maxAge: session.maxAgeSeconds, secure: remote });
    return c.redirect('/');
  });
  return app;
}
