import { createHmac, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_TIMESTAMP = 'x-erza-timestamp';
export const WEBHOOK_DELIVERY = 'x-erza-delivery';
export const WEBHOOK_SIGNATURE = 'x-erza-signature';

export const signWebhook = (secret: string, timestamp: string, delivery: string, body: string): string =>
  `sha256=${createHmac('sha256', secret).update(`${timestamp}.${delivery}.${body}`).digest('hex')}`;

export const sameSignature = (a: string, b: string): boolean => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

// A signed call is good once: a replay inside the time window carries the same signature, which is remembered until the window has passed on both sides.
export function replayGuard(windowMs: number, now: () => number = Date.now): (signature: string) => boolean {
  const seen = new Map<string, number>();
  return (signature) => {
    const at = now();
    for (const [k, t] of seen) if (at - t > 2 * windowMs) seen.delete(k);
    if (seen.has(signature)) return false;
    seen.set(signature, at);
    return true;
  };
}

export type SignedCheck = { ok: true; delivery: string } | { ok: false; status: 400 | 401; message: string; code?: 'webhook-replay' };

export function checkSigned(h: { timestamp: string; delivery: string; signature: string }, secret: string | null, raw: string, windowMs: number, now: number): SignedCheck {
  if (!/^\d{1,13}$/.test(h.timestamp) || !/^[\w.:-]{1,128}$/.test(h.delivery) || !h.signature) return { ok: false, status: 400, message: `The call needs the headers ${WEBHOOK_TIMESTAMP}, ${WEBHOOK_DELIVERY} and ${WEBHOOK_SIGNATURE}.` };
  if (!secret || !sameSignature(h.signature, signWebhook(secret, h.timestamp, h.delivery, raw))) return { ok: false, status: 401, message: 'The signature does not match.' };
  if (Math.abs(now - Number(h.timestamp) * 1000) > windowMs) return { ok: false, status: 401, message: 'The call is outside the replay window.', code: 'webhook-replay' };
  return { ok: true, delivery: h.delivery };
}
