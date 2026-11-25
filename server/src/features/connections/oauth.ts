import { readTruncated } from '../../shared/read-capped.ts';
import { createHash, randomBytes } from 'node:crypto';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { ServiceCatalog } from './catalog.ts';
import { scopesOf, type ServiceDefinition } from './definition.ts';
import type { ConnectionRecord, ConnectionStore, Credentials } from './store.ts';

export const CALLBACK_PATH = '/oauth/connections/callback';
type OAuth = Extract<ServiceDefinition['auth'], { kind: 'oauth2' }>;
interface Pending { service: string; name: string; settings: Record<string, string>; scopes: string[]; verifier: string; until: number }
export interface SignInInput { service: string; name?: string; settings?: Record<string, string>; use?: string[] }
interface Tokens { access: string; refresh?: string; expiresAt?: number; scope?: string }

export class NeedsReconnect extends Error {}

const oauthOf = (def: ServiceDefinition): OAuth => {
  if (def.auth.kind !== 'oauth2') throw new HttpError(`${def.name} does not use a sign-in.`, 400);
  return def.auth;
};

export function scopesFor(def: ServiceDefinition, use?: string[]): string[] {
  const picked = (item: { id: string }) => !use || use.includes(item.id);
  return [...new Set([...def.actions.filter(picked).flatMap(scopesOf), ...def.triggers.filter(picked).flatMap(scopesOf)])];
}

// Signs an account in with an OAuth app the person registered: the app's id and secret sit in the vault, the redirect is back to this computer.
export class OAuthFlow {
  private readonly config: Config;
  private readonly store: ConnectionStore;
  private readonly catalog: ServiceCatalog;
  private readonly fetchFn: typeof fetch;
  private readonly pending = new Map<string, Pending>();

  constructor(d: { config: Config; store: ConnectionStore; catalog: ServiceCatalog; fetchFn?: typeof fetch }) {
    this.config = d.config; this.store = d.store; this.catalog = d.catalog; this.fetchFn = d.fetchFn ?? fetch;
  }

  get redirectUri(): string { return `http://${this.config.host}:${this.config.port}${CALLBACK_PATH}`; }

  async start(input: SignInInput): Promise<string> {
    const def = this.catalog.get(input.service);
    if (!def) throw new HttpError('There is no such service.', 404);
    const auth = oauthOf(def);
    const app = await this.store.app(def.id);
    if (!app) throw new HttpError(`Register ERZA as an app with ${def.name} first and save its client id here; the guide on the service page shows how.`, 409, 'no-app');
    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const scopes = scopesFor(def, input.use);
    this.sweep();
    this.pending.set(state, { service: def.id, name: input.name || def.name, settings: input.settings ?? {}, scopes, verifier, until: Date.now() + this.config.connectionSignInMs });
    const to = new URL(auth.authorizeUrl);
    to.searchParams.set('response_type', 'code');
    to.searchParams.set('client_id', app.clientId);
    to.searchParams.set('redirect_uri', this.redirectUri);
    to.searchParams.set('state', state);
    if (scopes.length) to.searchParams.set('scope', scopes.join(auth.scopeSeparator));
    if (auth.pkce) { to.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url')); to.searchParams.set('code_challenge_method', 'S256'); }
    for (const [k, v] of Object.entries(auth.authorizeParams ?? {})) to.searchParams.set(k, v);
    return to.toString();
  }

  async finish(state: string, code: string): Promise<ConnectionRecord> {
    this.sweep();
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (!p) throw new HttpError('This sign-in link has expired or was already used. Start the sign-in again from ERZA.', 400);
    const def = this.catalog.get(p.service)!;
    let tokens: Tokens;
    try { tokens = await this.token(def, { grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, ...(oauthOf(def).pkce ? { code_verifier: p.verifier } : {}) }); } catch (e) { throw new HttpError(e instanceof Error ? e.message : String(e), 502); }
    const id = this.store.idFor(def.id);
    const granted = tokens.scope ? tokens.scope.split(/[\s,]+/).filter(Boolean) : p.scopes;
    await this.store.setCredentials(id, { access: tokens.access, ...(tokens.refresh ? { refresh: tokens.refresh } : {}), ...(tokens.expiresAt ? { expiresAt: tokens.expiresAt } : {}) });
    const rec: ConnectionRecord = { id, service: def.id, name: p.name, auth: 'oauth2', settings: p.settings, scopes: granted, createdAt: new Date().toISOString(), reconnect: null, expiresAt: tokens.expiresAt ?? null, hasRefresh: Boolean(tokens.refresh), hasSigningSecret: false };
    this.store.save(rec);
    return rec;
  }

  async fresh(rec: ConnectionRecord): Promise<Credentials> {
    if (rec.reconnect) throw new NeedsReconnect(rec.reconnect);
    const c = await this.store.credentials(rec.id);
    if (!c.access) throw new NeedsReconnect('This connection holds no token; connect it again.');
    if (!c.expiresAt || c.expiresAt - Date.now() > this.config.connectionRefreshSkewMs) return c;
    return this.refresh(rec, c);
  }

  async refresh(rec: ConnectionRecord, held?: Credentials): Promise<Credentials> {
    const c = held ?? await this.store.credentials(rec.id);
    const def = this.catalog.get(rec.service);
    const stop = (why: string): never => { this.store.patch(rec.id, { reconnect: why }); throw new NeedsReconnect(why); };
    if (!def) return stop('The service is no longer known to ERZA.');
    if (!c.refresh) return stop('The token ran out and this service gave no way to renew it. Connect it again.');
    let tokens: Tokens;
    try { tokens = await this.token(def, { grant_type: 'refresh_token', refresh_token: c.refresh }); } catch (e) { return stop(`Renewing the token failed: ${e instanceof Error ? e.message : String(e)} Connect it again.`); }
    const next: Credentials = { access: tokens.access, refresh: tokens.refresh ?? c.refresh, ...(tokens.expiresAt ? { expiresAt: tokens.expiresAt } : {}) };
    await this.store.setCredentials(rec.id, next);
    this.store.patch(rec.id, { expiresAt: tokens.expiresAt ?? null, hasRefresh: true, reconnect: null });
    return next;
  }

  async revoke(rec: ConnectionRecord): Promise<void> {
    const def = this.catalog.get(rec.service);
    const auth = def?.auth.kind === 'oauth2' ? def.auth : null;
    if (!auth?.revokeUrl) return;
    const c = await this.store.credentials(rec.id);
    const token = c.refresh ?? c.access;
    if (!token) return;
    await this.fetchFn(auth.revokeUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(this.config.connectionTimeoutMs) }).catch(() => {});
  }

  private async token(def: ServiceDefinition, form: Record<string, string>): Promise<Tokens> {
    const auth = oauthOf(def);
    const app = await this.store.app(def.id);
    if (!app) throw new Error('The app registration is missing.');
    const body = new URLSearchParams(form);
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (auth.tokenAuth === 'basic') headers.authorization = `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret ?? ''}`).toString('base64')}`;
    else { body.set('client_id', app.clientId); if (app.clientSecret) body.set('client_secret', app.clientSecret); }
    const res = await this.fetchFn(auth.tokenUrl, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(this.config.connectionTimeoutMs) });
    const text = await readTruncated(res.body, this.config.connectionResponseChars, this.config.connectionTimeoutMs);
    let json: Record<string, unknown>;
    try { json = JSON.parse(text) as Record<string, unknown>; } catch { json = Object.fromEntries(new URLSearchParams(text)); }
    if (!res.ok || typeof json.access_token !== 'string') throw new Error(`${def.name} refused the request (${res.status}${typeof json.error === 'string' ? `, ${json.error}` : ''}).`);
    const expires = Number(json.expires_in);
    return { access: json.access_token, ...(typeof json.refresh_token === 'string' ? { refresh: json.refresh_token } : {}), ...(Number.isFinite(expires) && expires > 0 ? { expiresAt: Date.now() + expires * 1000 } : {}), ...(typeof json.scope === 'string' ? { scope: json.scope } : {}) };
  }

  private sweep(): void { const now = Date.now(); for (const [k, v] of this.pending) if (v.until < now) this.pending.delete(k); }
}
