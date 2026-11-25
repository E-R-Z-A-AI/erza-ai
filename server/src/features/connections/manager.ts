import type { ConnectionView, ServiceView, TokenState } from '../../../../contracts/connections.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { ServiceCatalog } from './catalog.ts';
import { hostsOf, type ServiceDefinition } from './definition.ts';

export { hostsOf };
import type { OAuthFlow } from './oauth.ts';
import type { ConnectionRecord, ConnectionStore, Credentials } from './store.ts';

export type { ConnectionView, ServiceView, TokenState };

type Field = { key: keyof Credentials; label: string; secret: boolean };
const FIELDS: Record<string, Field[]> = {
  api_key: [{ key: 'key', label: 'API key', secret: true }],
  bearer: [{ key: 'token', label: 'Access token', secret: true }],
  basic: [{ key: 'username', label: 'Username or email', secret: false }, { key: 'password', label: 'Password or API token', secret: true }],
  aws_sigv4: [{ key: 'username', label: 'Access key id', secret: false }, { key: 'password', label: 'Secret access key', secret: true }],
};

const fieldsOf = (def: ServiceDefinition): Field[] => {
  const labels = def.auth.kind === 'basic' || def.auth.kind === 'aws_sigv4' ? def.auth.labels : undefined;
  return (FIELDS[def.auth.kind] ?? []).map((f) => (labels && (f.key === 'username' || f.key === 'password') ? { ...f, label: labels[f.key] } : f));
};

export class ConnectionManager {
  private readonly config: Config;
  private readonly store: ConnectionStore;
  private readonly catalog: ServiceCatalog;
  private readonly oauth: OAuthFlow;

  constructor(d: { config: Config; store: ConnectionStore; catalog: ServiceCatalog; oauth: OAuthFlow }) { this.config = d.config; this.store = d.store; this.catalog = d.catalog; this.oauth = d.oauth; }

  services(): ServiceView[] {
    return this.catalog.list().map((s) => ({
      id: s.id, name: s.name, category: s.category, icon: s.icon, brand: s.brand ?? null, docs: s.docs, summary: s.summary ?? null, auth: s.auth.kind,
      settings: Object.entries(s.settings ?? {}).map(([key, v]) => ({ key, label: v.label, example: v.example ?? null, optional: v.optional ?? false })),
      credentials: fieldsOf(s),
      actions: s.actions.map((a) => ({ id: a.id, title: a.title, summary: a.summary, risky: a.risky ?? null, scopes: a.scopes ?? [] })),
      triggers: s.triggers.map((t) => ({ id: t.id, title: t.title, summary: t.summary, kind: t.kind, scopes: t.scopes ?? [] })),
      setup: s.setup ? { console: s.setup.console, steps: s.setup.steps.map((x) => x.replaceAll('{redirectUri}', this.oauth.redirectUri)) } : null,
      appSet: this.store.appSet(s.id), signingSecret: s.signingSecret ?? null, verifyToken: s.verifyToken ?? null, imported: this.catalog.isUser(s.id), hosts: hostsOf(s),
    }));
  }

  view(rec: ConnectionRecord): ConnectionView {
    const left = rec.expiresAt === null ? null : rec.expiresAt - Date.now();
    const tokenState: TokenState = rec.auth !== 'oauth2' ? 'none' : rec.reconnect ? 'reconnect' : left === null ? 'ok' : left > 0 ? (left < this.config.connectionRefreshSkewMs * 5 && !rec.hasRefresh ? 'expiring' : 'ok') : rec.hasRefresh ? 'ok' : 'expired';
    const hook = this.catalog.get(rec.service)?.triggers.some((t) => t.kind === 'webhook');
    return { id: rec.id, service: rec.service, name: rec.name, auth: rec.auth, settings: rec.settings, scopes: rec.scopes, createdAt: rec.createdAt, tokenState, expiresAt: rec.expiresAt, reason: rec.reconnect, hasSigningSecret: rec.hasSigningSecret, hasVerifyToken: Boolean(rec.hasVerifyToken), webhookPath: hook ? `/hooks/services/${rec.id}` : null };
  }

  list(): ConnectionView[] { return this.store.list().map((r) => this.view(r)); }

  setSettings(def: ServiceDefinition, given: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, spec] of Object.entries(def.settings ?? {})) {
      const v = typeof (given as Record<string, unknown> | undefined)?.[k] === 'string' ? ((given as Record<string, string>)[k]).trim() : '';
      if (!v) { if (spec.optional) continue; throw new HttpError(`${spec.label} is required.`); }
      if (!/^[A-Za-z0-9._-]{1,100}$/.test(v) && !spec.pattern) throw new HttpError(`${spec.label} may hold letters, digits, dots and dashes only.`);
      if (spec.pattern && !new RegExp(spec.pattern).test(v)) throw new HttpError(`${spec.label} does not look right (${spec.example ?? spec.pattern}).`);
      out[k] = v;
    }
    return out;
  }

  async connectPlain(input: { service: string; name?: string; settings?: unknown; credentials?: Record<string, unknown>; signingSecret?: string; verifyToken?: string }): Promise<ConnectionView> {
    const def = this.catalog.get(input.service);
    if (!def) throw new HttpError('There is no such service.', 404);
    if (def.auth.kind === 'oauth2') throw new HttpError(`${def.name} signs in through the browser; use Connect on its page.`, 400);
    const fields = fieldsOf(def);
    const creds: Credentials = {};
    for (const f of fields) {
      const v = input.credentials?.[f.key];
      if (typeof v !== 'string' || !v.trim() || v.length > this.config.connectionValueChars) throw new HttpError(`${f.label} is required.`);
      creds[f.key as 'key'] = v.trim();
    }
    if (input.signingSecret) creds.signingSecret = input.signingSecret.slice(0, this.config.connectionValueChars);
    if (input.verifyToken) creds.verifyToken = input.verifyToken.slice(0, this.config.connectionValueChars);
    const name = (input.name ?? '').trim().slice(0, this.config.connectionNameChars) || def.name;
    const settings = this.setSettings(def, input.settings);
    const id = this.store.idFor(def.id);
    await this.store.setCredentials(id, creds);
    const rec: ConnectionRecord = { id, service: def.id, name, auth: def.auth.kind, settings, scopes: [], createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: Boolean(creds.signingSecret), hasVerifyToken: Boolean(creds.verifyToken) };
    this.store.save(rec);
    return this.view(rec);
  }

  async setSigningSecret(id: string, value: string): Promise<ConnectionView> {
    const rec = this.store.get(id);
    if (!rec) throw new HttpError('There is no such connection.', 404);
    if (!value || value.length > this.config.connectionValueChars) throw new HttpError('The signing secret is required.');
    await this.store.setCredentials(id, { ...(await this.store.credentials(id)), signingSecret: value });
    return this.view(this.store.patch(id, { hasSigningSecret: true }));
  }

  async setVerifyToken(id: string, value: string): Promise<ConnectionView> {
    const rec = this.store.get(id);
    if (!rec) throw new HttpError('There is no such connection.', 404);
    if (!value || value.length > this.config.connectionValueChars) throw new HttpError('The verify token is required.');
    await this.store.setCredentials(id, { ...(await this.store.credentials(id)), verifyToken: value });
    return this.view(this.store.patch(id, { hasVerifyToken: true }));
  }

  async disconnect(id: string): Promise<void> {
    const rec = this.store.get(id);
    if (!rec) throw new HttpError('There is no such connection.', 404);
    await this.oauth.revoke(rec);
    this.store.remove(id);
  }
}
