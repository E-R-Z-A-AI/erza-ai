import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { exportBlockerOf } from '../../server/src/features/workflows/index.ts';
import { FailLock } from '../../server/src/features/workflows/triggers/inbound/fail-lock.ts';
import { rawQueryWithoutToken, signWebhook } from '../../server/src/features/workflows/triggers/inbound/modes.ts';
import { webhookRoutes, type InboundV2, type WebhookDeps } from '../../server/src/features/workflows/triggers/inbound/pipeline.ts';
import type { HttpError } from '../../server/src/shared/http.ts';

const NOW = 1_700_000_000_000;
const SECRETS: Record<string, string> = { TOK: 'right-token', SIGN: 'sign-secret' };

function setup(config: Record<string, unknown>, o: { v2?: Partial<InboundV2> | false; active?: boolean; secret?: WebhookDeps['secret']; version?: () => Promise<never> } = {}) {
  const started: { input: unknown; key: string; trigger: unknown }[] = [];
  const audit: string[] = [];
  const v2: InboundV2 | undefined = o.v2 === false ? undefined : {
    queryKeys: 3, dedupeMs: 60_000, source: () => '1.2.3.4', lock: new FailLock({ limit: 3, windowMs: 60_000, lockoutMs: 300_000, maxKeys: 100 }), ...o.v2,
  };
  const def = { entry: 'start', nodes: [{ id: 'start', type: 'trigger.webhook', config }] };
  const app = new Hono();
  app.onError((e, c) => c.json({ error: e.message }, ((e as HttpError).status ?? 500) as 400));
  app.route('/', webhookRoutes({
    scope: PERSONAL_SCOPE,
    workflows: { get: async () => ({ workflow: { publishedVersionId: 'v1', active: o.active ?? true } }), version: o.version ?? (async () => ({ definition: def })) } as never,
    runs: {
      start: async (r: { input: unknown; idempotencyKey: string; trigger: unknown }) => {
        if (!started.some((s) => s.key === r.idempotencyKey)) started.push({ input: r.input, key: r.idempotencyKey, trigger: r.trigger });
        return `run-${started.length}`;
      },
    } as never,
    secret: o.secret ?? (async (n) => SECRETS[n] ?? null), windowMs: 300_000, bodyBytes: 10_000, bodyTimeoutMs: 1_000, now: () => NOW,
    audit: (detail, outcome) => audit.push(`${outcome} ${detail}`), v2,
  }));
  return { app, started, audit };
}

const signed = (raw: string, delivery = 'd1', secret = SECRETS.SIGN) => {
  const t = String(NOW / 1000);
  return { 'x-erza-timestamp': t, 'x-erza-delivery': delivery, 'x-erza-signature': signWebhook(secret, t, delivery, raw) };
};
const withToken = (token: string, extra: Record<string, string> = {}) => ({ 'x-erza-token': token, ...extra });

describe('webhook modes', () => {
  it('signed POST works as before and its run input has no query when none was sent', async () => {
    const { app, started } = setup({ secret: 'SIGN' });
    const res = await app.request('/hooks/workflows/w1', { method: 'POST', body: '{"a":1}', headers: signed('{"a":1}') });
    expect(res.status).toBe(202);
    expect(started).toEqual([{ input: { body: { a: 1 } }, key: 'webhook:w1:d1', trigger: { kind: 'webhook', id: 'd1' } }]);
  });

  it('token mode: the right token in the header starts a run; wrong, empty or another secret is 401; the token is never in the audit', async () => {
    const { app, started, audit } = setup({ mode: 'token', secret: 'TOK' });
    const post = (headers: Record<string, string>) => app.request('/hooks/workflows/w1', { method: 'POST', body: '{}', headers });
    expect((await post(withToken('right-token'))).status).toBe(202);
    expect((await post(withToken('wrong'))).status).toBe(401);
    expect((await post({})).status).toBe(401);
    expect((await post(withToken(SECRETS.SIGN))).status).toBe(401);
    expect(started).toHaveLength(1);
    expect(audit.join('\n')).not.toContain('right-token');
  });

  it('a header-mode token in the query is not accepted', async () => {
    const { app, started } = setup({ mode: 'token', secret: 'TOK' });
    expect((await app.request('/hooks/workflows/w1?token=right-token', { method: 'POST', body: '{}' })).status).toBe(401);
    expect(started).toHaveLength(0);
  });

  it('token in the query works only when configured, and is removed from the query the run sees', async () => {
    const { app, started, audit } = setup({ mode: 'token', secret: 'TOK', tokenIn: 'query', methods: ['GET'] });
    const res = await app.request('/hooks/workflows/w1?token=right-token&a=1&b=2&c=3&d=4');
    expect(res.status).toBe(202);
    expect(started[0].input).toEqual({ body: null, query: { a: '1', b: '2', c: '3' } });
    expect((await app.request('/hooks/workflows/w1?a=1', { headers: withToken('right-token') })).status).toBe(401);
    expect(audit.join('\n')).not.toContain('right-token');
  });

  it('token mode dedupes: the same idempotency key, or the same body inside the window, starts no second run', async () => {
    const { app, started } = setup({ mode: 'token', secret: 'TOK' });
    const post = (body: string, extra: Record<string, string> = {}) => app.request('/hooks/workflows/w1', { method: 'POST', body, headers: withToken('right-token', extra) });
    await post('{"x":1}', { 'idempotency-key': 'k1' });
    await post('{"x":2}', { 'idempotency-key': 'k1' });
    await post('{"x":3}');
    await post('{"x":3}');
    expect(started.map((s) => s.key)).toEqual(['webhook:w1:k1', expect.stringMatching(/^webhook:w1:h-/)]);
    expect((await post('{}', { 'idempotency-key': 'bad key!' })).status).toBe(400);
  });

  it('service mode accepts what the connection scheme accepts and refuses a stale or forged delivery', async () => {
    const verdicts = { ok: { verdict: 'ok', delivery: 'gh-1' }, stale: { verdict: 'stale' }, bad: { verdict: 'bad' }, none: { verdict: 'none' } } as const;
    let next: keyof typeof verdicts = 'ok';
    const seen: string[] = [];
    const { app, started } = setup({ mode: 'service', connection: 'c1', hook: 'push' }, { v2: { verifyService: async (cid, hook, i) => { seen.push(`${cid}/${hook}/${i.raw}`); return verdicts[next]; } } });
    const post = () => app.request('/hooks/workflows/w1', { method: 'POST', body: '{"e":1}' });
    expect((await post()).status).toBe(202);
    next = 'stale';
    expect((await post()).status).toBe(401);
    next = 'bad';
    expect((await post()).status).toBe(401);
    next = 'none';
    expect((await post()).status).toBe(404);
    expect(started.map((s) => s.trigger)).toEqual([{ kind: 'webhook', id: 'gh-1' }]);
    expect(seen[0]).toBe('c1/push/{"e":1}');
  });

  it('a signed GET signs the raw query string, and a GET on a POST-only trigger is 405 with Allow', async () => {
    const { app, started } = setup({ secret: 'SIGN', methods: ['GET'] });
    const res = await app.request('/hooks/workflows/w1?b=2&a=1', { headers: signed('b=2&a=1') });
    expect(res.status).toBe(202);
    expect(started[0].input).toEqual({ body: null, query: { b: '2', a: '1' } });
    const only = setup({ secret: 'SIGN' });
    const refused = await only.app.request('/hooks/workflows/w1?a=1');
    expect(refused.status).toBe(405);
    expect(refused.headers.get('allow')).toBe('POST');
    expect(rawQueryWithoutToken('?a=1&token=x&b=%2&token=y')).toBe('a=1&b=%2');
  });

  it('locks a source after the failure limit for bad proofs only: a correct token from the same address still starts a run', async () => {
    const { app, started } = setup({ mode: 'token', secret: 'TOK' });
    const post = (token: string) => app.request('/hooks/workflows/w1', { method: 'POST', body: '{}', headers: withToken(token) });
    for (let i = 0; i < 3; i += 1) expect((await post('nope')).status).toBe(401);
    const locked = await post('nope');
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(started).toHaveLength(0);
    expect((await post('right-token')).status).toBe(202);
    expect(started).toHaveLength(1);
  });

  it('with ACC_WORKFLOW_TRIGGERS_V2 off, a token webhook and every GET answer 404 like an unknown workflow', async () => {
    const off = setup({ mode: 'token', secret: 'TOK' }, { v2: false });
    expect((await off.app.request('/hooks/workflows/w1', { method: 'POST', body: '{}', headers: withToken('right-token') })).status).toBe(404);
    expect((await off.app.request('/hooks/workflows/w1')).status).toBe(404);
    expect(off.started).toHaveLength(0);
  });

  it('fails closed: a throwing secret lookup is 401, a throwing version lookup is 404, and neither starts a run', async () => {
    const vault = setup({ mode: 'token', secret: 'TOK' }, { secret: async () => { throw new Error('vault locked'); } });
    expect((await vault.app.request('/hooks/workflows/w1', { method: 'POST', body: '{}', headers: withToken('right-token') })).status).toBe(401);
    const version = setup({ mode: 'token', secret: 'TOK' }, { version: async () => { throw new Error('db'); } });
    expect((await version.app.request('/hooks/workflows/w1', { method: 'POST', body: '{}', headers: withToken('right-token') })).status).toBe(404);
    expect([...vault.started, ...version.started]).toHaveLength(0);
  });

  it('an inactive workflow answers 409 only after the proof holds', async () => {
    const { app } = setup({ mode: 'token', secret: 'TOK' }, { active: false });
    expect((await app.request('/hooks/workflows/w1', { method: 'POST', body: '{}', headers: withToken('bad') })).status).toBe(401);
    expect((await app.request('/hooks/workflows/w1', { method: 'POST', body: '{}', headers: withToken('right-token') })).status).toBe(409);
  });

  it('only a signed POST webhook answered at once can be exported to the client runner', () => {
    const blocker = (config: Record<string, unknown>) => exportBlockerOf({ type: 'trigger.webhook', config });
    expect(blocker({ secret: 'SIGN' })).toBeNull();
    expect(blocker({ mode: 'signed', secret: 'SIGN' })).toBeNull();
    for (const config of [{ mode: 'token', secret: 'TOK' }, { mode: 'service', connection: 'c1', hook: 'push' }, { secret: 'SIGN', methods: ['GET'] }, { secret: 'SIGN', reply: 'wait' }, { mode: 'token', secret: 'TOK', exposure: 'token' }, { nonsense: true }]) {
      expect(blocker(config), JSON.stringify(config)).toMatch(/runner takes only signed POST|not valid/);
    }
  });
});
