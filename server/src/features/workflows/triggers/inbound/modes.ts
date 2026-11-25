import { createHash } from 'node:crypto';
import type { Scope } from '../../../access/index.ts';
import type { WebhookConfig } from '../../nodes/trigger/webhook/spec.ts';
import { checkSigned, sameSignature as same, WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP } from '../../webhook-sign.ts';

export { signWebhook, WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP } from '../../webhook-sign.ts';
export const WEBHOOK_TOKEN = 'x-erza-token';
const IDEMPOTENCY = 'idempotency-key';
const DELIVERY_ID = /^[\w.:-]{1,128}$/;

export type Verdict = { ok: true; delivery: string } | { ok: false; status: 400 | 401 | 404; message: string; code?: string };
export type ServiceVerdict = { verdict: 'ok'; delivery: string } | { verdict: 'bad' | 'stale' | 'none' };

export interface ModeInput {
  method: 'POST' | 'GET';
  header: (name: string) => string | undefined;
  query: URLSearchParams;
  // POST: the body. GET: the raw query string without ?, its token parameter removed.
  raw: string;
  url: string;
  now: number;
}

export interface ModeDeps {
  secret: (name: string, scope: Scope) => Promise<string | null>;
  scope: Scope;
  windowMs: number;
  dedupeMs: number;
  verifyService?: (connectionId: string, hookId: string, i: ModeInput) => Promise<ServiceVerdict>;
}

const BAD_PROOF: Verdict = { ok: false, status: 401, message: 'The signature does not match.' };

// The query string as sent, minus any token parameter, so a GET can be signed and deduped without the token.
export function rawQueryWithoutToken(search: string): string {
  const name = (p: string) => { try { return decodeURIComponent(p.split('=')[0].replace(/\+/g, ' ')); } catch { return p; } };
  return search.replace(/^\?/, '').split('&').filter((p) => p && name(p) !== 'token').join('&');
}

async function signed(secretName: string, i: ModeInput, d: ModeDeps): Promise<Verdict> {
  const headers = { timestamp: i.header(WEBHOOK_TIMESTAMP) ?? '', delivery: i.header(WEBHOOK_DELIVERY) ?? '', signature: i.header(WEBHOOK_SIGNATURE) ?? '' };
  return checkSigned(headers, await d.secret(secretName, d.scope), i.raw, d.windowMs, i.now);
}

async function token(cfg: WebhookConfig, i: ModeInput, d: ModeDeps): Promise<Verdict> {
  const given = (cfg.tokenIn === 'query' ? i.query.get('token') : i.header(WEBHOOK_TOKEN)) ?? '';
  const secret = await d.secret(cfg.secret!, d.scope);
  if (!secret || !given || !same(given, secret)) return { ok: false, status: 401, message: 'The token does not match.' };
  const key = i.header(IDEMPOTENCY);
  if (key !== undefined) return DELIVERY_ID.test(key) ? { ok: true, delivery: key } : { ok: false, status: 400, message: 'The idempotency-key header must be 1 to 128 letters, digits, dots, colons, dashes or underscores.' };
  const bucket = Math.floor(i.now / d.dedupeMs);
  return { ok: true, delivery: `h-${createHash('sha256').update(`${i.method}\n${bucket}\n${i.raw}`).digest('hex').slice(0, 32)}` };
}

async function service(cfg: WebhookConfig, i: ModeInput, d: ModeDeps): Promise<Verdict> {
  if (!d.verifyService) return { ok: false, status: 404, message: 'No such webhook.' };
  const v = await d.verifyService(cfg.connection!, cfg.hook!, i);
  if (v.verdict === 'ok') return DELIVERY_ID.test(v.delivery) ? { ok: true, delivery: v.delivery } : BAD_PROOF;
  if (v.verdict === 'none') return { ok: false, status: 404, message: 'No such webhook.' };
  return v.verdict === 'stale' ? { ok: false, status: 401, message: 'The call is outside the replay window.', code: 'webhook-replay' } : BAD_PROOF;
}

export function verify(cfg: WebhookConfig, i: ModeInput, d: ModeDeps): Promise<Verdict> {
  if (cfg.mode === 'token') return token(cfg, i, d);
  if (cfg.mode === 'service') return service(cfg, i, d);
  return signed(cfg.secret!, i, d);
}
