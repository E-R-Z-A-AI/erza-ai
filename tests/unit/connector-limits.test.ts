import { describe, expect, it } from 'vitest';
import type { Limits } from '../../server/src/features/connections/definition.ts';
import { createLimiter, LimitRefused } from '../../server/src/features/connections/sdk/limiter.ts';
import { askedWait, DEFAULT_RETRY, pause, retryDecision } from '../../server/src/features/connections/sdk/retry.ts';

const cfg = { queueMax: 50, waitMaxMs: 60_000, retryMax: 3, retryBaseMs: 500, retryMaxWaitMs: 30_000 };
const NOW = Date.parse('2026-11-22T10:00:00Z');
const decide = (o: Partial<Parameters<typeof retryDecision>[0]> = {}) => retryDecision({ status: 503, method: 'GET', risky: null, idempotent: false, attempt: 0, headers: () => undefined, retry: DEFAULT_RETRY, cfg, now: NOW, random: () => 0.5, ...o });
const limits = (perMinute?: number, perDay?: number, concurrent = 4): Limits => ({ buckets: { default: { ...(perMinute ? { perMinute } : {}), ...(perDay ? { perDay } : {}) } }, concurrent, retry: DEFAULT_RETRY });
const settle = async <T>(ps: Promise<T>[]) => (await Promise.allSettled(ps));

describe('retryDecision', () => {
  it('a 429 on a send retries, a 503 on the same send does not', () => {
    expect(decide({ status: 429, method: 'POST', risky: 'send' }).retry).toBe(true);
    expect(decide({ status: 503, method: 'POST', risky: 'send' }).retry).toBe(false);
    expect(decide({ status: 503, method: 'POST', risky: 'publish', idempotent: true }).retry).toBe(false);
  });

  it('a 503 on a GET retries; a network error on a POST retries only when the action is idempotent', () => {
    expect(decide({ status: 503 }).retry).toBe(true);
    expect(decide({ status: 'network', method: 'POST' }).retry).toBe(false);
    expect(decide({ status: 'network', method: 'POST', idempotent: true }).retry).toBe(true);
    expect(decide({ status: 'network', method: 'DELETE', risky: 'delete' }).retry).toBe(false);
  });

  it('only listed statuses retry, and never past retryMax', () => {
    expect(decide({ status: 500 }).retry).toBe(false);
    expect(decide({ status: 429, attempt: 3 }).retry).toBe(false);
  });

  it('honours Retry-After as seconds and as an HTTP date, and ignores garbage and negative values', () => {
    expect(decide({ status: 429, headers: (h) => (h === 'retry-after' ? '7' : undefined) })).toEqual({ retry: true, waitMs: 7000 });
    expect(decide({ status: 429, headers: () => new Date(NOW + 12_000).toUTCString() })).toEqual({ retry: true, waitMs: 12_000 });
    for (const bad of ['soon', '-5', '1e9x', new Date(NOW - 5000).toUTCString()]) expect(decide({ status: 429, headers: () => bad })).toEqual({ retry: true, waitMs: 375 });
    expect(askedWait(undefined, NOW)).toBeNull();
  });

  it('a wait past the longest allowed fails and names the wait', () => {
    expect(decide({ status: 429, headers: () => '120' })).toEqual({ retry: false, tooLongMs: 120_000 });
  });

  it('the step abort ends a wait at once', async () => {
    const ac = new AbortController();
    const started = Date.now();
    const p = pause(10_000, ac.signal);
    ac.abort(new Error('stopped'));
    await expect(p).rejects.toThrow('stopped');
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('limiter', () => {
  it('the per-minute window holds under 200 parallel calls', async () => {
    const l = createLimiter({ queueMax: 500, waitMaxMs: 50 }, () => NOW);
    const r = await settle(Array.from({ length: 200 }, () => l.acquire('c1', limits(10, undefined, 32), 'default')));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(10);
    expect(r.filter((x) => x.status === 'rejected').every((x) => (x as PromiseRejectedResult).reason instanceof LimitRefused)).toBe(true);
  });

  it('the per-day counter holds', async () => {
    const l = createLimiter({ queueMax: 500, waitMaxMs: 1000 }, () => NOW);
    const r = await settle(Array.from({ length: 200 }, () => l.acquire('c1', limits(undefined, 3, 32), 'default').then((rel) => { rel(); })));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
  });

  it('the queue cap refuses the rest, and flooding one connection does not starve another', async () => {
    const l = createLimiter({ queueMax: 5, waitMaxMs: 5000 });
    const flood = Array.from({ length: 200 }, () => l.acquire('a', limits(10_000, undefined, 1), 'default'));
    const other = await l.acquire('b', limits(10_000, undefined, 1), 'default');
    expect(typeof other).toBe('function');
    const first = await flood[0]!;
    const refused = (await settle(flood.slice(6))).map((x) => (x as PromiseRejectedResult).reason?.reason);
    expect(refused.every((x) => x === 'queue')).toBe(true);
    first();
    first();
    const next = await flood[1]!;
    next();
    for (const p of flood.slice(2, 6)) (await p)();
  });

  it('an error inside the limiter refuses the call', async () => {
    const l = createLimiter(cfg);
    const broken = { buckets: {}, concurrent: 1, retry: DEFAULT_RETRY } as unknown as Limits;
    await expect(l.acquire('c', broken, 'nope')).rejects.toMatchObject({ reason: 'error' });
  });

  it('an abort while waiting refuses the call', async () => {
    const l = createLimiter({ queueMax: 5, waitMaxMs: 5000 });
    const held = await l.acquire('c', limits(10_000, undefined, 1), 'default');
    const ac = new AbortController();
    const waiting = l.acquire('c', limits(10_000, undefined, 1), 'default', ac.signal);
    ac.abort(new Error('stop'));
    await expect(waiting).rejects.toMatchObject({ reason: 'aborted' });
    held();
  });
});
