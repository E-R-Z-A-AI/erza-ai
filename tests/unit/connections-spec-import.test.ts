import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { connectionRoutes } from '../../server/src/features/connections/routes.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import { guardedFor } from '../../server/src/features/mcp/probe.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const config = loadConfig({ ...isolatedEnv(tempDir('data')), ACC_CONNECTION_SPEC_BYTES: '2000' });
const app = (fetchFn: typeof fetch) => {
  const a = new Hono();
  a.onError((e, c) => c.json({ error: e.message }, ((e as HttpError).status ?? 500) as 400));
  a.route('/', connectionRoutes({ connections: {} as never, config, fetchFn }));
  return a;
};
const call = (fetchFn: typeof fetch) => app(fetchFn).request('/api/connections/import', { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1' }, body: JSON.stringify({ url: 'https://api.example.test/openapi.json' }) });

describe('importing a service description by address', () => {
  it('asks for the guarded fetch with redirects off and reports a redirect target', async () => {
    let seen: RequestInit | undefined;
    const res = await call((async (_u: unknown, init?: RequestInit) => { seen = init; return new Response(null, { status: 302, headers: { location: '/v2/openapi.json' } }); }) as typeof fetch);
    expect(seen?.redirect).toBe('manual');
    expect(res.status).toBe(502);
    expect((await res.json() as { error: string }).error).toContain('https://api.example.test/v2/openapi.json');
  });

  it('stops reading an oversized body at the cap', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulled += 1; c.enqueue(new Uint8Array(1000)); } });
    const res = await call((async () => new Response(body)) as typeof fetch);
    expect(res.status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });

  it('never echoes body content in an error', async () => {
    const res = await call((async () => new Response('{"secret": "hunter2", oops')) as typeof fetch);
    const text = JSON.stringify(await res.json());
    expect(res.status).toBe(400);
    expect(text).not.toContain('hunter2');
  });
});

describe('MCP transports', () => {
  it('use the guarded fetch for remote addresses, direct for loopback, none for stdio', () => {
    const guarded = (() => {}) as unknown as typeof fetch;
    const http = (url: string) => ({ transport: 'http', url, headers: {} }) as never;
    expect(guardedFor(http('https://mcp.example.test/mcp'), guarded)).toBe(guarded);
    expect(guardedFor(http('http://127.0.0.1:9000/mcp'), guarded)).toBeUndefined();
    expect(guardedFor({ transport: 'stdio', command: 'x', args: [], env: {} } as never, guarded)).toBeUndefined();
  });
});
