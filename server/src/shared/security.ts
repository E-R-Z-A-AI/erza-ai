import { timingSafeEqual } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Audit } from './audit.ts';
import type { Config } from './config.ts';
import type { publicGate } from './public-gate.ts';
import { cliRefusal, remoteGate, viaRemote, type RemoteFacts } from './remote.ts';
import { sessionMayCall, type SessionTokens } from './session-tokens.ts';

export function allowedHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host.toLowerCase());
}

export function tokenMatches(expected: string, given: string | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const CREDENTIAL_KEY = 'credential';
export type Credential = { kind: 'owner'; cli?: true } | { kind: 'browser' } | { kind: 'session'; sessionId: string };

export const viaTokenFile = (c: Context): boolean => (c.get(CREDENTIAL_KEY) as { cli?: true } | undefined)?.cli === true;
// The person at this computer in the paired page: not the token file, a session token or another device.
export const byPersonHere = (c: Context, config: Config): boolean => (c.get(CREDENTIAL_KEY) as Credential | undefined)?.kind === 'browser' && !viaRemote(c, config);

export const TOKEN_HEADER = 'x-acc-token';
// Cookies ignore ports, so two ERZAs on one machine must not share a name.
export const browserCookie = (port: number): string => `acc_browser_${port}`;
export const PAIRING_ROUTE = '/api/pairing';
export const PAIR_PAGE = '/pair';
export const DEVICE_PAIRING_ROUTE = '/api/pairing/device';
export const REVOKE_ROUTE = '/api/pairing/revoke-all';

export type BrowserKind = 'local' | 'remote';
export interface BrowserCredentials { kind(value: string | undefined): BrowserKind | undefined }

// A session works only where it was paired: a local cookie carried to a remote host (or back) is no credential.
export const cookieAuthed = (c: Context, config: Config, browser?: BrowserCredentials): boolean =>
  browser?.kind(getCookie(c, browserCookie(config.port))) === (viaRemote(c, config) ? 'remote' : 'local');

// A cookie rides along on any request a page makes, so a state change must come from this origin.
const sameOrigin = (c: Context): boolean => {
  const site = c.req.header('sec-fetch-site');
  return site ? site === 'same-origin' : c.req.header('origin') !== undefined;
};

// The bridge listens on loopback, but any page the user opens can still reach loopback. So every API call must carry
// the per-start token (a cross-origin page cannot read it), come from an allowed Origin if it has one, and name this
// host (DNS rebinding presents another). This is access control for a local tool, not a sandbox: what it allows
// still runs with the user's permissions.
// A tunnel host (ACC_PUBLIC_HOSTS) reaches only what the public gate allows; nothing else runs for it.
export function guard(config: Config, token: string, audit: Audit, facts: RemoteFacts, sessionTokens?: SessionTokens, browser?: BrowserCredentials, publicOnes?: ReturnType<typeof publicGate>): MiddlewareHandler {
  const remote = remoteGate(config, audit, facts);
  const cliSeen = new Map<string, number>();
  return async (c, next) => {
    const host = c.req.header('host');
    const open = await publicOnes?.check(c);
    if (open instanceof Response) return open;
    if (open !== 'allowed' && !allowedHost(host, config.port) && !config.remoteHosts.includes(host?.toLowerCase() ?? '')) return c.json({ error: 'Unexpected Host header.' }, 403);
    const refused = open === 'allowed' ? null : await remote(c);
    if (refused) return refused;
    if (c.req.path.startsWith('/api/')) {
      const origin = c.req.header('origin');
      if (origin && !config.allowedOrigins.includes(origin)) return c.json({ error: `Origin ${origin} is not allowed.` }, 403);
      if (c.req.header('sec-fetch-site') === 'cross-site') return c.json({ error: 'Cross-site requests are not allowed.' }, 403);
      const given = c.req.header(TOKEN_HEADER);
      if (tokenMatches(token, given)) {
        const refused = config.cliFull ? null : await cliRefusal(c, facts);
        if (refused) {
          const key = `${c.req.method} ${c.req.path}`.slice(0, config.auditDetailChars);
          const now = Date.now();
          if (now - (cliSeen.get(key) ?? -Infinity) >= config.remoteAuditMs) {
            for (const [k, at] of cliSeen) if (now - at >= config.remoteAuditMs) cliSeen.delete(k);
            cliSeen.set(key, now);
            audit({ actor: 'app', area: 'access', action: 'token file refused', detail: key, outcome: 'denied' });
          }
          return c.json({ error: refused }, 403);
        }
        c.set(CREDENTIAL_KEY, (config.cliFull ? { kind: 'owner' } : { kind: 'owner', cli: true }) satisfies Credential);
      } else {
        const scope = sessionTokens?.scope(given);
        if (scope) {
          if (!await sessionMayCall(scope, c.req.method, c.req.path, () => c.req.text())) {
            if (sessionTokens!.refuse(given!) === 1) audit({ actor: 'agent', area: 'access', action: 'session token refused', sessionId: scope.sessionId, projectId: scope.projectId, detail: `${c.req.method} ${c.req.path}`.slice(0, config.auditDetailChars), outcome: 'denied' });
            return c.json({ error: 'A session token does not allow this call.' }, 403);
          }
          c.set(CREDENTIAL_KEY, { kind: 'session', sessionId: scope.sessionId } satisfies Credential);
        } else if (given === undefined && c.req.path !== PAIRING_ROUTE && cookieAuthed(c, config, browser)) {
          if (!['GET', 'HEAD'].includes(c.req.method) && !sameOrigin(c)) return c.json({ error: 'A browser session may change things only from this page.' }, 403);
          c.set(CREDENTIAL_KEY, { kind: 'browser' } satisfies Credential);
        } else return c.json({ error: 'Not signed in. Run "erza open" to open ERZA in your browser.' }, 401);
      }
    }
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
    // A page that set its own, stricter policy (a file preview) keeps it.
    if (!c.req.path.startsWith('/api/') && !c.res.headers.has('Content-Security-Policy')) {
      c.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      c.header('X-Frame-Options', 'DENY');
    }
  };
}
