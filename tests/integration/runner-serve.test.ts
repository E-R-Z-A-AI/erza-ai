import http from 'node:http';
import type net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { runnerConfig } from '../../server/src/features/workflows/standalone/config.ts';
import type { Host } from '../../server/src/features/workflows/standalone/host.ts';
import { serve, tokenMatches } from '../../server/src/features/workflows/standalone/http/server.ts';

const host = { start: async () => ({ id: 'run-1', status: 'finished', output: { ok: true }, failure: null, interrupts: {} }) } as unknown as Host;
const open: http.Server[] = [];

async function start(env: Record<string, string> = {}): Promise<string> {
  const server = serve(host, runnerConfig(env));
  open.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
}

afterEach(() => { for (const s of open.splice(0)) { s.closeAllConnections(); s.close(); } });

const run = (url: string, init: RequestInit = {}) => fetch(`${url}/run`, { method: 'POST', body: '{}', ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) } });

describe('runner serve token', () => {
  it('accepts the right token and refuses a wrong one of any length without throwing', async () => {
    expect(tokenMatches('Bearer s3cret', 's3cret')).toBe(true);
    for (const wrong of [undefined, '', 'Bearer s3', 'Bearer s3cret-and-much-longer', 'Bearer s3creX']) expect(tokenMatches(wrong, 's3cret')).toBe(false);
    const url = await start({ RUNNER_HTTP_TOKEN: 's3cret' });
    expect((await run(url, { headers: { authorization: 'Bearer a-very-long-wrong-token-indeed' } })).status).toBe(401);
    expect((await run(url, { headers: { authorization: 'Bearer s3cret' } })).status).toBe(200);
  });
});

const post = (url: string, body: string, headers: Record<string, string> = {}) => run(url, { body, headers });

describe('runner serve limits', () => {
  it('answers GET /health with ok and nothing else, with or without a token', async () => {
    const url = await start({ RUNNER_HTTP_TOKEN: 's3cret' });
    const res = await fetch(`${url}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('gives 413 for a body over the configured cap, and accepts one under it', async () => {
    const url = await start({ RUNNER_MAX_BODY_BYTES: '64' });
    expect((await post(url, JSON.stringify({ pad: 'x'.repeat(200) }))).status).toBe(413);
    expect((await post(url, '{}')).status).toBe(200);
  });

  it('gives 408 when a body does not finish in time', async () => {
    const url = await start({ RUNNER_BODY_TIMEOUT_MS: '150' });
    const { port } = new URL(url);
    const status = await new Promise<string>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/run', method: 'POST', headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' } }, (res) => resolve(String(res.statusCode)));
      req.on('error', reject);
      req.write('{"a"');
    });
    expect(status).toBe('408');
  });

  it('gives 429 past the per-address limit and takes health outside it', async () => {
    const url = await start({ RUNNER_RATE_LIMIT: '2' });
    expect([(await post(url, '{}')).status, (await post(url, '{}')).status, (await post(url, '{}')).status]).toEqual([200, 200, 429]);
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });

  it('refuses a limit that is not a whole number', () => {
    expect(() => runnerConfig({ RUNNER_RATE_LIMIT: '0' })).toThrow(/RUNNER_RATE_LIMIT/);
  });

  it('keeps the defaults in one place', () => {
    expect(runnerConfig({})).toMatchObject({ maxBodyBytes: 1_000_000, bodyTimeoutMs: 10_000, rateLimit: 60, rateWindowMs: 60_000 });
  });
});
