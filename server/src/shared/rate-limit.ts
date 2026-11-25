import type { Context, MiddlewareHandler } from 'hono';
import { HttpError } from './http.ts';

export interface RateSettings { perMinute: number; burst: number; maxKeys: number; pathMultiple?: number }

interface Bucket { tokens: number; at: number }

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  private readonly s: RateSettings;
  private readonly now: () => number;

  constructor(s: RateSettings, now: () => number = Date.now) { this.s = s; this.now = now; }

  // Seconds to wait when the key is over its rate, else 0 and a token is spent.
  take(key: string): number {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.s.burst, at: t };
    b.tokens = Math.min(this.s.burst, b.tokens + ((t - b.at) * this.s.perMinute) / 60_000);
    b.at = t;
    this.buckets.delete(key);
    this.buckets.set(key, b);
    while (this.buckets.size > this.s.maxKeys) this.buckets.delete(this.buckets.keys().next().value as string);
    if (b.tokens >= 1) { b.tokens -= 1; return 0; }
    return Math.ceil(((1 - b.tokens) * 60) / this.s.perMinute);
  }
}

export type SourceOf = (c: Context) => string;

// The socket address; forwarded headers are not trusted, as any caller can send them.
export const socketAddress: SourceOf = (c) => (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'unknown';

const scaled = (s: RateSettings): RateSettings => ({ ...s, perMinute: s.perMinute * (s.pathMultiple ?? 1), burst: s.burst * (s.pathMultiple ?? 1) });

// Runs before any body is read; a limiter that throws refuses the call.
export function inboundRateGate(s: RateSettings, source: SourceOf = socketAddress, limiters = { pair: new RateLimiter(s), id: new RateLimiter(scaled(s)) }): MiddlewareHandler {
  return async (c, next) => {
    let wait: number;
    try { wait = Math.max(limiters.id.take(c.req.path), limiters.pair.take(`${c.req.path}\n${source(c)}`)); } catch { throw new HttpError('The call could not be checked, so it was refused.', 503); }
    if (wait > 0) {
      c.header('Retry-After', String(wait));
      throw new HttpError('Too many calls. Try again later.', 429);
    }
    await next();
  };
}
