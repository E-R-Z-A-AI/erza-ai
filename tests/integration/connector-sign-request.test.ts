import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ServiceCalls } from '../../server/src/features/connections/calls.ts';
import { ActionSchema } from '../../server/src/features/connections/definition.ts';
import { signedRequestStep } from '../../server/src/features/workflows/engine/service-step.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const ME = { kind: 'personal' as const, id: 'me' };
const TOKEN = 'tok-sign-0123456789abcdef';
const got: { method: string; url: string; headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
let origin = '';
let status = 200;
const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    got.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) });
    if (req.url?.startsWith('/api/bucket/file.bin') && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="file.bin"' }); res.end(Buffer.from([1, 2, 3])); return; }
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ echo: req.headers.authorization ?? null }));
  });
});
beforeAll(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { got.length = 0; status = 200; });

const action = (a: Record<string, unknown>) => ActionSchema.parse({ title: 'A', summary: 'A.', input: { type: 'object', properties: {} }, ...a });
function svc(auth: Record<string, unknown>, creds: Record<string, string>, actions: ReturnType<typeof action>[] = []) {
  const store = memoryFileStore();
  const def = { id: 'svc', name: 'Svc', baseUrl: `${origin}/api`, auth, actions, triggers: [] };
  const rec = { id: 'c1', name: 'Svc', service: 'svc', auth: auth.kind, scopes: [], settings: { region: 'eu-west-1' }, reconnect: null };
  const calls = new ServiceCalls({ config: loadConfig({ ACC_CONNECTION_RETRY_BASE_MS: '10' }), catalog: { get: () => def } as never, store: { get: () => rec, credentials: async () => creds } as never, oauth: {} as never, files: () => store });
  return { calls, store };
}

describe('signRequest', () => {
  it('signs an address under the base URL with the login and hides it in the answer', async () => {
    const { calls } = svc({ kind: 'bearer' }, { token: TOKEN });
    const out = await calls.signRequest('c1', { method: 'POST', url: `${origin}/api/items?x=1`, body: '{"a":1}' });
    expect(out).toMatchObject({ status: 200, ok: true, body: { echo: 'Bearer [hidden]' } });
    expect(got[0]).toMatchObject({ method: 'POST', url: '/api/items?x=1' });
    expect(got[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(got[0]!.headers['content-type']).toBe('application/json');
  });

  it('refuses another host, another path, a path that climbs out, userinfo and another scheme, before sending', async () => {
    const { calls } = svc({ kind: 'bearer' }, { token: TOKEN });
    const port = new URL(origin).port;
    for (const bad of [`http://localhost:${port}/api/x`, `${origin}/admin`, `${origin}/apix`, `${origin}/api/../admin`, `${origin}/api/%2e%2e/admin`, `http://u:p@127.0.0.1:${port}/api/x`, `https://127.0.0.1:${port}/api/x`, 'not a url']) {
      await expect(calls.signRequest('c1', { method: 'GET', url: bad }), bad).rejects.toThrow();
    }
    expect(got).toHaveLength(0);
  });

  it('a POST after a 503 is not repeated, a GET is', async () => {
    const { calls } = svc({ kind: 'bearer' }, { token: TOKEN });
    status = 503;
    expect((await calls.signRequest('c1', { method: 'POST', url: `${origin}/api/x`, body: 'hi' })).ok).toBe(false);
    expect(got).toHaveLength(1);
    got.length = 0;
    await calls.signRequest('c1', { method: 'GET', url: `${origin}/api/x` });
    expect(got.length).toBeGreaterThan(1);
  });

  it('a service with no login is refused', async () => {
    const { calls } = svc({ kind: 'none' }, {});
    await expect(calls.signRequest('c1', { method: 'GET', url: `${origin}/api/x` })).rejects.toThrow(/no web login/);
  });
});

describe('signed services and files', () => {
  const sigv4 = { kind: 'aws_sigv4', service: 's3' };
  const keys = { username: 'AKIDEXAMPLE', password: 'secret-access-key-0123456789' };
  const fileActions = [
    action({ id: 'download', method: 'GET', path: '/bucket/file.bin', files: { download: true } }),
    action({ id: 'upload-raw', method: 'PUT', path: '/bucket/up.bin', input: { type: 'object', properties: { doc: { type: 'file' } }, required: ['doc'] }, files: { upload: { param: 'doc', as: 'raw' } } }),
    action({ id: 'upload-form', method: 'POST', path: '/bucket', input: { type: 'object', properties: { doc: { type: 'file' } }, required: ['doc'] }, files: { upload: { param: 'doc', as: 'multipart' } } }),
  ];

  it('a signed download and a signed raw upload work, with the body hash in the signature', async () => {
    const { calls, store } = svc(sigv4, keys, fileActions);
    const down = await calls.execute('c1', 'svc', 'download', {}, undefined, { scope: ME, runId: 'r', nodeId: 'n' });
    expect(down.output).toMatchObject({ name: 'file.bin', size: 3 });
    expect(String(got[0]!.headers.authorization)).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\//);
    const doc = store.add(ME, 'up.bin', 'payload bytes');
    await calls.execute('c1', 'svc', 'upload-raw', { doc }, undefined, { scope: ME, runId: 'r', nodeId: 'n' });
    const up = got.at(-1)!;
    expect(up.body.toString()).toBe('payload bytes');
    expect(up.headers['x-amz-content-sha256']).toBe(createHash('sha256').update('payload bytes').digest('hex'));
    expect(JSON.stringify([down, got.map((g) => g.url)])).not.toContain(keys.password);
  });

  it('a multipart upload to a signed service is still refused before sending', async () => {
    const { calls, store } = svc(sigv4, keys, fileActions);
    const doc = store.add(ME, 'up.bin', 'x');
    await expect(calls.execute('c1', 'svc', 'upload-form', { doc }, undefined, { scope: ME, runId: 'r', nodeId: 'n' })).rejects.toThrow(/multipart form cannot be signed/);
    expect(got).toHaveLength(0);
  });
});

describe('the signed request step', () => {
  const base = { runId: 'r', nodeId: 'n', attempt: 1, scope: ME, runAs: 'me', projectId: 'p1', signal: new AbortController().signal, emit: () => {} };
  const policy = (o: { deny?: string[]; allow?: string[] | null; tiers?: string[] } = {}) => async () => ({ deniedTiers: o.tiers ?? [], egressHosts: { deny: o.deny ?? [], allow: o.allow ?? null } }) as never;

  it('refuses an account not placed in the project, a denied host and a denied tier, and otherwise signs through ServiceCalls', async () => {
    const sent: unknown[] = [];
    const calls = { signRequest: async (id: string, r: unknown) => { sent.push([id, r]); return { status: 200, ok: true, body: {} }; } };
    const unplaced = signedRequestStep({ calls, policy: policy(), placed: () => 'That account is not available in this project.' });
    await expect(unplaced({ ...base, connectionId: 'c1', method: 'GET', url: 'https://api.example.com/x' })).rejects.toThrow(/not available in this project/);
    await expect(signedRequestStep({ calls, policy: policy({ deny: ['api.example.com'] }) })({ ...base, connectionId: 'c1', method: 'GET', url: 'https://api.example.com/x' })).rejects.toThrow(/denies/);
    await expect(signedRequestStep({ calls, policy: policy({ tiers: ['network'] }) })({ ...base, connectionId: 'c1', method: 'GET', url: 'https://api.example.com/x' })).rejects.toThrow(/network tier/);
    expect(sent).toHaveLength(0);
    await signedRequestStep({ calls, policy: policy(), placed: () => null })({ ...base, connectionId: 'c1', method: 'POST', url: 'https://api.example.com/x', body: { a: 1 } });
    expect(sent).toEqual([['c1', { method: 'POST', url: 'https://api.example.com/x', body: '{"a":1}' }]]);
  });
});
