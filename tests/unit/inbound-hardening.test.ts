import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { resumeRoutes } from '../../server/src/features/workflows/resume-hook.ts';
import { webhookRoutes } from '../../server/src/features/workflows/webhook.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import { inboundRateGate, RateLimiter } from '../../server/src/shared/rate-limit.ts';
import { readCapped } from '../../server/src/shared/read-capped.ts';

const enc = new TextEncoder();
function chunked(chunks: number, size: number, stallAfter = Infinity) {
  const state = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (state.pulled >= stallAfter) return new Promise(() => {});
      if (state.pulled >= chunks) { ctrl.close(); return; }
      state.pulled += 1;
      ctrl.enqueue(enc.encode('x'.repeat(size)));
    },
    cancel() { state.cancelled = true; },
  });
  return { body, state };
}
const status = async (p: Promise<unknown>) => p.then(() => 0, (e: unknown) => (e as HttpError).status);

describe('readCapped', () => {
  it('reads a body under the cap, and an empty one', async () => {
    expect(await readCapped(chunked(3, 10).body, 100, 1000)).toHaveLength(30);
    expect(await readCapped(null, 100, 1000)).toBe('');
  });

  it('stops a chunked body near the cap with 413 and cancels the stream', async () => {
    const { body, state } = chunked(10_000, 100);
    expect(await status(readCapped(body, 1_000, 1000))).toBe(413);
    expect(state.pulled).toBeLessThan(20);
    expect(state.cancelled).toBe(true);
  });

  it('refuses a stalled body with 408', async () => {
    const { body } = chunked(5, 10, 1);
    expect(await status(readCapped(body, 1_000, 30))).toBe(408);
  });
});

describe('RateLimiter', () => {
  const s = { perMinute: 60, burst: 3, maxKeys: 5 };
  it('spends the burst, then refuses with a wait, then refills', () => {
    let t = 0;
    const l = new RateLimiter(s, () => t);
    expect([l.take('a'), l.take('a'), l.take('a')]).toEqual([0, 0, 0]);
    expect(l.take('a')).toBeGreaterThan(0);
    t = 1_000;
    expect(l.take('a')).toBe(0);
  });

  it('keeps no more keys than the cap when keys are sprayed', () => {
    const l = new RateLimiter(s);
    for (let i = 0; i < 1_000; i += 1) l.take(`k${i}`);
    expect((l as unknown as { buckets: Map<string, unknown> }).buckets.size).toBe(5);
  });
});

describe('inboundRateGate', () => {
  const app = (gate: ReturnType<typeof inboundRateGate>, reads: { n: number }) => {
    const a = new Hono();
    a.onError((e, c) => c.json({ error: e.message }, (e as HttpError).status as 429));
    a.use('/hooks/*', gate);
    a.post('/hooks/x/:id', async (c) => { reads.n += 1; return c.text(await c.req.text()); });
    return a;
  };

  it('answers 429 with Retry-After on a flood, before the body is read', async () => {
    const reads = { n: 0 };
    const a = app(inboundRateGate({ perMinute: 60, burst: 2, maxKeys: 100 }, () => '1.2.3.4'), reads);
    const hit = () => a.request('/hooks/x/w1', { method: 'POST', body: 'hi' });
    expect([(await hit()).status, (await hit()).status]).toEqual([200, 200]);
    const res = await hit();
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(reads.n).toBe(2);
  });

  it('limits an id across every source', async () => {
    const reads = { n: 0 };
    let ip = 0;
    const a = app(inboundRateGate({ perMinute: 60, burst: 2, maxKeys: 100 }, () => `ip${ip++}`), reads);
    const codes = [];
    for (let i = 0; i < 4; i += 1) codes.push((await a.request('/hooks/x/w1', { method: 'POST', body: 'hi' })).status);
    expect(codes).toEqual([200, 200, 429, 429]);
  });

  it('keeps one source from starving the real sender: the path bucket is a multiple of the source rate', async () => {
    const reads = { n: 0 };
    let from = 'attacker';
    const a = app(inboundRateGate({ perMinute: 60, burst: 2, maxKeys: 100, pathMultiple: 10 }, () => from), reads);
    const hit = async () => (await a.request('/hooks/x/w1', { method: 'POST', body: 'hi' })).status;
    expect([await hit(), await hit(), await hit()]).toEqual([200, 200, 429]);
    from = 'sender';
    expect(await hit()).toBe(200);
  });

  it('refuses when the limiter throws', async () => {
    const reads = { n: 0 };
    const broken = { take: () => { throw new Error('boom'); } } as unknown as RateLimiter;
    const a = app(inboundRateGate({ perMinute: 60, burst: 2, maxKeys: 100 }, () => 'ip', { pair: broken, id: broken }), reads);
    expect((await a.request('/hooks/x/w1', { method: 'POST', body: 'hi' })).status).toBe(503);
    expect(reads.n).toBe(0);
  });
});

describe('the hooks read their body capped', () => {
  const stream = (chunks: number, size: number, stallAfter?: number) => chunked(chunks, size, stallAfter).body;
  const post = (a: Hono, path: string, body: ReadableStream<Uint8Array>) => a.request(path, { method: 'POST', body, duplex: 'half', headers: { 'x-erza-timestamp': '1', 'x-erza-delivery': 'd', 'x-erza-signature': 's' } } as RequestInit);
  const fail = (h: Hono) => h.onError((e, c) => c.json({ error: e.message }, (e as HttpError).status as 413));

  const webhook = fail(webhookRoutes({ workflows: { get: async () => { throw new Error('none'); }, version: async () => { throw new Error('none'); } } as never, runs: {} as never, secret: async () => null, scope: PERSONAL_SCOPE, windowMs: 1, bodyBytes: 1_000, bodyTimeoutMs: 50 }));
  const resume = fail(resumeRoutes({ workflows: {} as never, runs: {} as never, service: {} as never, secret: async () => null, windowMs: 1, bodyBytes: 1_000, bodyTimeoutMs: 50 }));

  for (const [name, app, path] of [['webhook', webhook, '/hooks/workflows/w1'], ['resume', resume, '/hooks/workflows/runs/r1/resume/n1']] as const) {
    it(`${name}: 413 for a chunked body past the cap, 408 for a stalled one`, async () => {
      expect((await post(app, path, stream(10_000, 100))).status).toBe(413);
      expect((await post(app, path, stream(5, 10, 1))).status).toBe(408);
    });
  }
});
