import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SessionPayload { sid: string; origin: string; exp: number }

const b64 = (b: Buffer | string): string => Buffer.from(b).toString('base64url');
const mac = (secret: string, payload: string): Buffer => createHmac('sha256', secret).update(payload).digest();

export function mintToken(p: SessionPayload, secret: string): string {
  const payload = b64(JSON.stringify(p));
  return `${payload}.${b64(mac(secret, payload))}`;
}

export function readToken(token: string, secret: string, now = Date.now()): SessionPayload | null {
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const given = Buffer.from(sig, 'base64url');
  const want = mac(secret, payload);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SessionPayload;
    return typeof p.sid === 'string' && typeof p.origin === 'string' && typeof p.exp === 'number' && p.exp > now ? p : null;
  } catch { return null; }
}
