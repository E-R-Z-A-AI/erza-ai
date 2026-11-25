import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { readOrRefuse } from '../../shared/read-capped.ts';
import type { ServiceCatalog } from './catalog.ts';
import type { ServiceTrigger, Verify } from './definition.ts';
import { dig } from './mapping.ts';
import type { ConnectionStore } from './store.ts';

type Hook = Extract<ServiceTrigger, { kind: 'webhook' }>;
export interface Delivery { connectionId: string; service: string; trigger: string; key: string; payload: unknown }
export type Deliver = (d: Delivery) => Promise<number>;
type Headers = (name: string) => string | undefined;

const same = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const byName = ([a]: [string, string], [b]: [string, string]) => (a < b ? -1 : a > b ? 1 : 0);

export function signature(v: Exclude<Verify, { scheme: 'token' }>, secret: string, body: string, header: Headers, url = ''): string {
  const form = () => [...new URLSearchParams(body)].sort(byName).map(([k, x]) => k + x).join('');
  const signed = v.signed.replace(/\{(body|url|form|header\.[\w-]+)\}/g, (_, t: string) => (t === 'body' ? body : t === 'url' ? url : t === 'form' ? form() : header(t.slice(7)) ?? ''));
  return `${v.prefix ?? ''}${createHmac(v.scheme === 'hmac-sha1' ? 'sha1' : 'sha256', secret).update(signed).digest(v.encoding)}`;
}

function timestampedHolds(v: Exclude<Verify, { scheme: 'token' }>, secret: string, body: string, header: Headers, now: number, windowMs: number): 'ok' | 'bad' | 'stale' {
  const parts = (header(v.header) ?? '').split(',').map((p): [string, string] => { const at = p.indexOf('='); return at < 0 ? [p.trim(), ''] : [p.slice(0, at).trim(), p.slice(at + 1).trim()]; });
  const t = parts.find(([k]) => k === 't')?.[1] ?? '';
  const signed = v.signed.replace(/\{t\}/g, () => t).replace(/\{body\}/g, () => body);
  const expected = createHmac('sha256', secret).update(signed).digest(v.encoding);
  if (!t || !parts.some(([k, sig]) => k === 'v1' && sig !== undefined && same(sig, expected))) return 'bad';
  return !Number.isFinite(Number(t)) || Math.abs(now - Number(t) * 1000) > windowMs ? 'stale' : 'ok';
}

export function signatureHolds(v: Verify, secret: string, body: string, header: Headers, now: number, windowMs: number, url = ''): 'ok' | 'bad' | 'stale' {
  if (v.scheme === 'timestamped-v1') return timestampedHolds(v, secret, body, header, now, windowMs);
  const given = header(v.header) ?? '';
  if (v.scheme === 'token') return given && same(given, secret) ? 'ok' : 'bad';
  if (!given || !same(given, signature(v, secret, body, header, url))) return 'bad';
  if (v.timestampHeader) {
    const t = Number(header(v.timestampHeader));
    if (!Number.isFinite(t) || Math.abs(now - t * 1000) > windowMs) return 'stale';
  }
  return 'ok';
}

const deliveryKey = (id: Hook['deliveryId'], header: Headers, body: unknown, raw: string): string | undefined =>
  id.from === 'raw' ? createHash('sha256').update(raw).digest('hex') : pick(id.from, id.name, header, body);

const pick = (from: 'header' | 'body', name: string, header: Headers, body: unknown): string | undefined => {
  const v = from === 'header' ? header(name) : dig(body, name);
  return typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
};

// The address the provider called, as it signed it: a tunnel's forwarded host and scheme win over the local ones.
const publicUrl = (raw: string, header: Headers): string => {
  const u = new URL(raw);
  return `${header('x-forwarded-proto') ?? u.protocol.slice(0, -1)}://${header('x-forwarded-host') ?? header('host') ?? u.host}${u.pathname}${u.search}`;
};

export interface HookDeps { config: Config; catalog: ServiceCatalog; store: ConnectionStore; deliver: Deliver; now?: () => number; audit?: (detail: string, outcome: 'accepted' | 'refused') => void }

// Public to the token guard and signed instead: the connection's signing secret proves each delivery came from the service.
export function serviceHookRoutes(d: HookDeps): Hono {
  const app = new Hono();
  const now = d.now ?? Date.now;

  app.post('/hooks/services/:cid', async (c) => {
    const cid = c.req.param('cid');
    const refuse = (message: string, status: number, code?: string): never => { d.audit?.(`${cid}: ${message}`, 'refused'); throw new HttpError(message, status, code); };
    if (Number(c.req.header('content-length') ?? 0) > d.config.workflowWebhookBodyBytes) refuse('The body is too large.', 413);
    const raw = await readOrRefuse(c.req.raw.body, d.config.workflowWebhookBodyBytes, d.config.workflowWebhookBodyTimeoutMs, refuse);

    const rec = d.store.get(cid);
    const def = rec && d.catalog.get(rec.service);
    const hooks = (def?.triggers ?? []).filter((t): t is Hook => t.kind === 'webhook');
    const secret = rec ? (await d.store.credentials(cid)).signingSecret : undefined;
    if (!rec || !def || !hooks.length || !secret) return refuse('No such webhook.', 404);

    const header: Headers = (n) => c.req.header(n);
    const asForm = (header('content-type') ?? '').includes('application/x-www-form-urlencoded');
    let body: unknown = null;
    if (asForm) body = Object.fromEntries(new URLSearchParams(raw));
    else if (raw) { try { body = JSON.parse(raw); } catch { /* checked after the signature */ } }
    const url = publicUrl(c.req.url, header);
    const checked = hooks.map((h) => signatureHolds(h.verify, secret, raw, header, now(), d.config.workflowWebhookWindowMs, url));
    if (!checked.includes('ok')) return refuse(checked.includes('stale') ? 'The call is outside the replay window.' : 'The signature does not match.', 401, checked.includes('stale') ? 'webhook-replay' : undefined);
    if (raw && body === null && !asForm) return refuse('The body is not valid JSON.', 400);

    const ask = hooks.find((h) => h.challenge && dig(body, h.challenge.whenPath) === h.challenge.equals);
    if (ask?.challenge) return c.text(String(dig(body, ask.challenge.replyPath) ?? ''));

    let started = 0;
    for (const h of hooks) {
      if (pick(h.event.from, h.event.name, header, body) !== h.event.equals) continue;
      const key = deliveryKey(h.deliveryId, header, body, raw);
      if (!key) continue;
      started += await d.deliver({ connectionId: cid, service: def.id, trigger: h.id, key, payload: body });
    }
    d.audit?.(`${cid}: ${started} run(s) started`, 'accepted');
    return c.json({ started }, 202);
  });

  app.get('/hooks/services/:cid', async (c) => {
    const cid = c.req.param('cid');
    const refuse = (message: string, status: number): never => { d.audit?.(`${cid}: ${message}`, 'refused'); throw new HttpError(message, status); };
    const rec = d.store.get(cid);
    const hooks = (rec && d.catalog.get(rec.service)?.triggers || []).filter((t): t is Hook => t.kind === 'webhook');
    if (!rec || !hooks.length) return refuse('No such webhook.', 404);
    const shake = hooks.find((h) => h.handshake)?.handshake;
    if (shake && c.req.query('hub.mode') === 'subscribe') {
      const expected = (await d.store.credentials(cid)).verifyToken;
      if (!expected || !same(c.req.query('hub.verify_token') ?? '', expected)) return refuse('The verify token does not match.', 403);
      return c.text(c.req.query('hub.challenge') ?? '');
    }
    return c.req.method === 'HEAD' ? c.body(null, 200) : refuse('No such webhook.', 404);
  });

  return app;
}

export type DeliveryVerdict = { verdict: 'ok'; delivery: string } | { verdict: 'bad' | 'stale' | 'none' };

// A workflow webhook in service mode: the delivery is proved by the connection's own signing scheme, and named by the service's own id.
export function deliveryVerifier(d: { catalog: ServiceCatalog; store: ConnectionStore; windowMs: number }) {
  return async (connectionId: string, hookId: string, i: { header: Headers; raw: string; url: string; now: number }): Promise<DeliveryVerdict> => {
    const rec = d.store.get(connectionId);
    const hook = (rec && d.catalog.get(rec.service)?.triggers || []).find((t): t is Hook => t.kind === 'webhook' && t.id === hookId);
    const secret = rec && hook ? (await d.store.credentials(connectionId)).signingSecret : undefined;
    if (!hook || !secret) return { verdict: 'none' };
    const held = signatureHolds(hook.verify, secret, i.raw, i.header, i.now, d.windowMs, publicUrl(i.url, i.header));
    if (held !== 'ok') return { verdict: held };
    let body: unknown = null;
    try { body = i.raw ? JSON.parse(i.raw) : null; } catch { /* the id may sit in a header */ }
    const key = deliveryKey(hook.deliveryId, i.header, body, i.raw);
    return key ? { verdict: 'ok', delivery: key } : { verdict: 'bad' };
  };
}
