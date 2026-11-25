import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { matchUrl, parsePattern, type UrlPattern } from '../../server/src/features/workflows/agent/tools/request-url.ts';
import { requestTool } from '../../server/src/features/workflows/agent/tools/request.ts';
import type { ToolDeps } from '../../server/src/features/workflows/agent/tools/handle.ts';
import { httpStep } from '../../server/src/features/workflows/engine/http-step.ts';
import type { AgentStepRequest, HttpStepRequest } from '../../server/src/features/workflows/engine/port.ts';
import { toolReach } from '../../server/src/features/workflows/nodes/agent/loop/reach.ts';
import { guardedFetch, NetGuard } from '../../server/src/shared/net-guard/index.ts';

const SECRET = 'sk-request-secret-0123456789abcdef';
let server: http.Server;
let port = 0;
const seen: { url: string; auth: string | undefined; method: string }[] = [];
beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push({ url: req.url ?? '', auth: req.headers.authorization, method: req.method ?? '' });
    if (req.url?.startsWith('/api/hop')) { res.writeHead(302, { location: 'http://ten.example.com/' }); res.end(); return; }
    res.writeHead(req.url?.startsWith('/api/echo') ? 401 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ youSent: req.headers.authorization ?? null, path: req.url }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => { server.close(); });

const req = { runId: 'r1', nodeId: 'agent', attempt: 1, scope: { kind: 'personal', id: 'me' }, runAs: 'me', projectId: null, signal: new AbortController().signal, emit: () => {}, workflowId: 'w1' } as unknown as AgentStepRequest;
const pat = (p: string, schemes = ['https']) => parsePattern(p, schemes) as UrlPattern;

describe('the request URL matcher', () => {
  it('matches exact hosts, *.host and path prefixes', () => {
    expect(matchUrl(pat('https://api.example.com/v1/*'), 'https://api.example.com/v1/items?a=1')).toBeNull();
    expect(matchUrl(pat('https://*.example.com/*'), 'https://eu.api.example.com/x')).toBeNull();
    expect(matchUrl(pat('https://api.example.com/v1/status'), 'https://API.example.com/v1/status')).toBeNull();
  });

  it('refuses the usual tricks, decided on the parsed address', () => {
    const p = pat('https://host.example.com/api/*');
    for (const bad of ['https://evil.com/@host.example.com/api/x', 'https://host.example.com.evil.com/api/x', 'https://host.example.com/api/../admin', 'https://host.example.com/api/%2e%2e/admin', 'http://host.example.com/api/x', 'https://user:pw@host.example.com/api/x', 'https://host.example.com:8443/api/x', 'https://host.example.com./api/x', 'https://example.com/api/x', 'not a url']) {
      expect(matchUrl(p, bad), bad).not.toBeNull();
    }
    expect(matchUrl(pat('https://api.example.com/v1/status'), 'https://api.example.com/v1/status/more')).not.toBeNull();
  });

  it('refuses a bad pattern: a bare *, an IP, localhost, userinfo, another scheme, a * inside the path', () => {
    for (const bad of ['https://*/x', 'https://10.0.0.1/x', 'https://localhost/x', 'https://a@b.example.com/x', 'ftp://b.example.com/x', 'http://b.example.com/x', 'https://b.example.com/a*/b*', 'https://b.example.com/x?q=1']) {
      expect(typeof parsePattern(bad, ['https']), bad).toBe('string');
    }
  });
});

function deps(resolve: Record<string, string>, privateHosts: string[] = [], calls: HttpStepRequest[] = []): ToolDeps {
  const guard = new NetGuard({ privateHosts, dnsTimeoutMs: 1_000, resolve: async (h) => (resolve[h] ? [resolve[h]] : []) });
  const binding = httpStep({ secret: async (name) => (name === 'API_KEY' ? SECRET : null), policy: async () => ({ egressHosts: { deny: [] }, deniedTiers: [] }) as never, timeoutMs: 2_000, maxTimeoutMs: 2_000, responseChars: 10_000, fetchFn: guardedFetch(guard) });
  return {
    mcp: { openTools: async () => { throw new Error('none'); } }, screen: (() => null) as never, outputChars: 10_000, labelChars: 40,
    http: async (r) => { calls.push(r); return binding(r); }, request: { schemes: ['https', 'http'], bodyChars: 50, patternChars: 500 },
  };
}
const tool = (urlPattern: string, method: 'GET' | 'POST' | 'DELETE' = 'GET', extra: Record<string, unknown> = {}) => ({ id: 't1', approval: 'inherit' as const, kind: 'request' as const, method, urlPattern, ...extra });

describe('the request tool', () => {
  it('fixes the method and login; the model gives only url, query and body, inside the size limit', async () => {
    const calls: HttpStepRequest[] = [];
    const h = requestTool(tool(`http://ok.example.com:${port}/api/*`, 'POST', { secret: { name: 'API_KEY', header: 'Authorization', prefix: 'Bearer ' } }), req, deps({ 'ok.example.com': '127.0.0.1' }, ['ok.example.com'], calls));
    expect(h).toMatchObject({ grantKey: 'request:POST:ok.example.com/api/', gate: { kind: 'http' } });
    expect(h.risky({})).toBe(true);
    expect(Object.keys((h.inputSchema as { properties: object }).properties)).toEqual(['url', 'query', 'body']);
    expect(h.refuse!({ url: `http://ok.example.com:${port}/api/x`, body: 'x'.repeat(60) })).toMatch(/ACC_WORKFLOW_REQUEST_BODY_CHARS/);
    expect(h.refuse!({ url: `http://ok.example.com:${port}/admin` })).toMatch(/outside/);
    const out = String(await h.call({ url: `http://ok.example.com:${port}/api/items`, query: { q: 'a' }, body: { n: 1 }, method: 'DELETE', headers: { 'x-evil': '1' } }, req.signal));
    expect(calls[0].method).toBe('POST');
    expect(Object.keys(calls[0].headers)).toEqual(['Authorization']);
    expect(seen.at(-1)).toMatchObject({ method: 'POST', url: '/api/items?q=a', auth: `Bearer ${SECRET}` });
    expect(out).toMatch(/^<untrusted/);
    expect(out).not.toContain(SECRET);
  });

  it('scrubs the secret when the server echoes it back, and never puts it in the url, state or result', async () => {
    const h = requestTool(tool(`http://ok.example.com:${port}/api/*`, 'GET', { secret: { name: 'API_KEY', header: 'Authorization', prefix: 'Bearer ' } }), req, deps({ 'ok.example.com': '127.0.0.1' }, ['ok.example.com']));
    const out = String(await h.call({ url: `http://ok.example.com:${port}/api/echo` }, req.signal));
    expect(out).toContain('401');
    expect(out).not.toContain(SECRET);
  });

  it('refuses a host that resolves to loopback, a private range, metadata or ::1, and returns a redirect instead of following it', async () => {
    const d = deps({ 'loop.example.com': '127.0.0.1', 'ten.example.com': '10.0.0.5', 'meta.example.com': '169.254.169.254', 'six.example.com': '::1', 'ok.example.com': '127.0.0.1' }, ['ok.example.com']);
    for (const host of ['loop', 'ten', 'meta', 'six']) {
      const h = requestTool(tool(`http://${host}.example.com:${port}/*`), req, d);
      await expect(h.call({ url: `http://${host}.example.com:${port}/x` }, req.signal), host).rejects.toThrow(/resolves to/);
    }
    const before = seen.length;
    const hop = String(await requestTool(tool(`http://ok.example.com:${port}/api/*`), req, d).call({ url: `http://ok.example.com:${port}/api/hop` }, req.signal));
    expect(hop).toContain('302');
    expect(seen.length).toBe(before + 1);
  });

  it('refuses a connected-account login where signing is not wired, and a GET body', () => {
    expect(() => requestTool(tool('https://api.example.com/*', 'GET', { connectionId: 'c1' }), req, deps({}))).toThrow(/not available here/);
    expect(requestTool(tool('https://api.example.com/*'), req, deps({})).refuse!({ url: 'https://api.example.com/a', body: 'x' })).toMatch(/takes no body/);
    expect(requestTool(tool('https://api.example.com/*'), req, deps({})).risky({})).toBe(false);
  });

  it('a connected-account request goes through the signed binding, never the plain one, and lists the account for the manifest', async () => {
    const plain: HttpStepRequest[] = [];
    const signed: unknown[] = [];
    const d = { ...deps({}, [], plain), signedRequest: async (r: { connectionId: string; method: string; url: string; body?: unknown }) => { signed.push({ connectionId: r.connectionId, method: r.method, url: r.url, body: r.body }); return { status: 200, ok: true, body: { done: true } }; } };
    const h = requestTool(tool('https://api.example.com/v1/*', 'POST', { connectionId: 'c1' }), req, d);
    expect(h.risky({})).toBe(true);
    const out = String(await h.call({ url: 'https://api.example.com/v1/items', body: { n: 1 } }, req.signal));
    expect(out).toContain('done');
    expect(signed).toEqual([{ connectionId: 'c1', method: 'POST', url: 'https://api.example.com/v1/items', body: { n: 1 } }]);
    expect(plain).toHaveLength(0);
    await expect(h.call({ url: 'https://api.example.com/admin' }, req.signal)).rejects.toThrow();
    expect(toolReach(tool('https://api.example.com/v1/*', 'POST', { connectionId: 'c1' }))).toEqual({ hosts: ['api.example.com'], secrets: [], tools: ['request:POST:api.example.com/v1/@c1'], connections: [{ connectionId: 'c1', scopes: ['request:POST:api.example.com/v1/@c1'] }] });
    expect(h.grantKey).toBe('request:POST:api.example.com/v1/@c1');
  });

  it('declares its host, secret and key for the manifest', () => {
    expect(toolReach(tool('https://*.example.com/v1/*', 'DELETE', { secret: { name: 'API_KEY', header: 'X-Key' } }))).toEqual({ hosts: ['example.com'], secrets: ['API_KEY'], tools: ['request:DELETE:*.example.com/v1/'] });
  });
});
