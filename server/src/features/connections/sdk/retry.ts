import type { Limits, Risk } from '../definition.ts';

export interface LimiterConfig { queueMax: number; waitMaxMs: number; retryMax: number; retryBaseMs: number; retryMaxWaitMs: number }

// tooLongMs: the service asked for a wait past retryMaxWaitMs, so the call fails and names it.
export type RetryDecision = { retry: false; tooLongMs?: number } | { retry: true; waitMs: number };

export const DEFAULT_RETRY: Limits['retry'] = { statuses: [429, 503], headers: ['retry-after'] };

const SAFE_METHODS = new Set(['GET', 'HEAD', 'PUT', 'DELETE']);

// Seconds or an HTTP date; anything else, or a time in the past, is ignored.
export function askedWait(value: string | undefined, now: number): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.ceil(Number(v) * 1000);
  if (!/[a-z]/i.test(v)) return null;
  const at = Date.parse(v);
  return Number.isFinite(at) && at >= now ? at - now : null;
}

export function retryDecision(a: {
  status: number | 'network'; method: string; risky: Risk | null; idempotent: boolean;
  attempt: number; headers: (name: string) => string | undefined; retry: Limits['retry']; cfg: LimiterConfig; now: number; random?: () => number;
}): RetryDecision {
  if (a.attempt >= a.cfg.retryMax) return { retry: false };
  const repeatable = !a.risky && (SAFE_METHODS.has(a.method.toUpperCase()) || a.idempotent);
  // The provider did not process a 429, so even a send may go again; anything else could be a double send.
  if (a.status === 'network' ? !repeatable : !a.retry.statuses.includes(a.status) || (a.status !== 429 && !repeatable)) return { retry: false };
  const step = a.cfg.retryBaseMs * 2 ** a.attempt;
  const jittered = step / 2 + (a.random ?? Math.random)() * (step / 2);
  const asked = Math.max(0, ...a.retry.headers.map((h) => askedWait(a.headers(h), a.now) ?? 0));
  const waitMs = Math.ceil(Math.max(jittered, asked));
  return waitMs > a.cfg.retryMaxWaitMs ? { retry: false, tooLongMs: waitMs } : { retry: true, waitMs };
}

export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    const stop = () => { clearTimeout(timer); reject(signal!.reason); };
    signal?.addEventListener('abort', stop, { once: true });
  });
}
