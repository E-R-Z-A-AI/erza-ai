import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Policy } from '../../server/src/features/access/index.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { checkMcpCall } from '../../server/src/features/executor/index.ts';
import { screenRequest, isProtected } from '../../server/src/features/sessions/index.ts';
import { httpStep } from '../../server/src/features/workflows/engine/http-step.ts';
import { mcpStep } from '../../server/src/features/workflows/engine/mcp-step.ts';
import type { HttpStepRequest, ToolStepRequest } from '../../server/src/features/workflows/engine/port.ts';
import { expandPreset, PRESETS } from '../../server/src/features/workflows/presets.ts';
import { nodeSpec } from '../../server/src/features/workflows/registry.ts';
import { signWebhook, webhookRoutes } from '../../server/src/features/workflows/webhook.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';

const OPEN: Policy = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, locked: [] };
const SECRET = 'sk-test-9f8e7d6c5b4a39281706';
const base = { runId: 'r', nodeId: 'n', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'owner', projectId: 'p1' as string | null, signal: new AbortController().signal, emit: () => {} };

let server: http.Server;
let origin = '';
const seen: { method: string; url: string; auth?: string; body: string }[] = [];
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization, body });
      if (req.url === '/redirect') { res.writeHead(302, { location: '/elsewhere' }).end(); return; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ echoedAuth: req.headers.authorization ?? null, got: body }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

describe('the HTTP step', () => {
  const step = (policy: Partial<Policy> = {}, vault: Record<string, string> = { API_KEY: SECRET }) =>
    httpStep({ secret: async (name) => vault[name] ?? null, policy: async () => ({ ...OPEN, ...policy }), timeoutMs: 2_000, maxTimeoutMs: 5_000, responseChars: 10_000, fetchFn: fetch });
  const request = (over: Partial<HttpStepRequest> = {}): HttpStepRequest => ({ ...base, method: 'GET', url: { literal: `${origin}/x` }, headers: {}, ...over });

  it('resolves {{secret.NAME}} in a literal header at the call and scrubs the answer that echoes it', async () => {
    seen.length = 0;
    const out = await step()(request({ headers: { Authorization: { literal: 'Bearer {{secret.API_KEY}}' } } }));
    expect(seen[0].auth).toBe(`Bearer ${SECRET}`);
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out.body).toEqual({ echoedAuth: 'Bearer [secret API_KEY]', got: '' });
  });

  it('never resolves a secret reference that arrives in computed data', async () => {
    seen.length = 0;
    await step()(request({ method: 'POST', body: { value: { note: '{{secret.API_KEY}}' } } }));
    expect(seen[0].body).toContain('{{secret.API_KEY}}');
    expect(seen[0].body).not.toContain(SECRET);
  });

  it('sends a computed object as JSON, and names a missing secret without a value', async () => {
    seen.length = 0;
    await step()(request({ method: 'POST', body: { value: { a: 1 } } }));
    expect(JSON.parse(seen[0].body)).toEqual({ a: 1 });
    await expect(step({}, {})(request({ headers: { Authorization: { literal: '{{secret.API_KEY}}' } } }))).rejects.toThrow('The secret API_KEY is not in the vault.');
  });

  it('follows the policy: a denied host, a host outside the allow list and the metadata address are refused before any request', async () => {
    seen.length = 0;
    await expect(step({ egressHosts: { allow: null, deny: ['127.0.0.1'] } })(request())).rejects.toThrow('Policy denies 127.0.0.1');
    await expect(step({ egressHosts: { allow: ['example.com'], deny: [] } })(request())).rejects.toThrow('Policy allows only example.com');
    await expect(step()(request({ url: { literal: 'http://169.254.169.254/latest' } }))).rejects.toThrow('metadata');
    expect(seen).toHaveLength(0);
  });

  it('returns a redirect instead of following it, so a secret header never reaches another host', async () => {
    expect((await step()(request({ url: { literal: `${origin}/redirect` } }))).status).toBe(302);
  });

  it('gives up at its timeout', async () => {
    const slow = http.createServer(() => {});
    await new Promise<void>((r) => slow.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/`;
    await expect(step()(request({ url: { literal: url }, timeoutMs: 150 }))).rejects.toThrow('did not answer within 150 ms');
    slow.closeAllConnections();
    slow.close();
  });

  it('names the host and the reason when nothing answers, not only "fetch failed"', async () => {
    const closed = http.createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((r) => closed.close(() => r()));
    await expect(step()(request({ url: { literal: `http://127.0.0.1:${port}/` } }))).rejects.toThrow(`Could not reach 127.0.0.1:${port}: ECONNREFUSED.`);
  });
});

describe('the MCP tool step', () => {
  const config = loadConfig({ ACC_DATA_DIR: tempDir('workflow-tools') });
  const upstream = path.resolve(import.meta.dirname, '../support/mcp-proxy-upstream.mjs');
  const screen = (call: { projectId: string | null; server: string; tool: string; arguments: unknown }) => checkMcpCall(call, {
    config, rules: { [call.tool]: 'allow' }, guard: { screen: () => null },
    danger: (text) => screenRequest('command', text, undefined, process.cwd(), config, { strict: true }), isProtected: (target) => isProtected(target, process.cwd(), config.protectedPaths),
  });
  const step = (rules: Record<string, 'allow' | 'deny'>, policy: Partial<Policy> = {}) => mcpStep({
    connections: { specs: async (ids) => ({ specs: [{ id: ids[0], spec: { name: 'fixture', transport: 'stdio' as const, command: process.execPath, args: [upstream], env: {}, toolRules: rules } }], unchecked: [] }) },
    secret: async (name) => (name === 'API_KEY' ? SECRET : null), policy: async () => ({ ...OPEN, ...policy }), screen, clientName: 'test', outputChars: 10_000, previewChars: 200, fetchFn: fetch,
  });
  const call = (over: Partial<ToolStepRequest> = {}): ToolStepRequest => ({ ...base, connectionId: 'c1', tool: 'read_note', arguments: { text: { literal: 'hello' } }, approved: false, ...over });

  it('runs a tool the person allowed, and keeps what it answers', async () => {
    expect(await step({ read_note: 'allow' })(call())).toEqual({ kind: 'done', result: 'read_note:hello' });
  }, 30_000);

  it('asks first for a tool with no rule, and runs it once approved', async () => {
    const out = await step({})(call());
    expect(out).toMatchObject({ kind: 'needs-approval' });
    expect((out as { question: string }).question).toContain('read_note');
    expect(await step({})(call({ approved: true }))).toEqual({ kind: 'done', result: 'read_note:hello' });
  }, 30_000);

  it('refuses a denied tool, and a command ERZA never runs, even when approved', async () => {
    await expect(step({ drop_table: 'deny' })(call({ tool: 'drop_table', approved: true }))).rejects.toThrow('Denied by your MCP tool policy');
    await expect(step({ read_note: 'allow' })(call({ arguments: { text: { literal: 'rm -rf /' } }, approved: true }))).rejects.toThrow('ERZA never runs this');
  }, 30_000);

  it('refuses a remote connection when the policy denies the network tier', async () => {
    const remote = mcpStep({
      connections: { specs: async (ids) => ({ specs: [{ id: ids[0], spec: { name: 'far', transport: 'http' as const, url: 'https://mcp.example.com/mcp', headers: {}, toolRules: { read_note: 'allow' } } }], unchecked: [] }) },
      secret: async () => null, policy: async () => ({ ...OPEN, deniedTiers: ['network'] }), screen, clientName: 'test', outputChars: 100, previewChars: 100, fetchFn: fetch,
    });
    await expect(remote(call())).rejects.toThrow('Policy denies the network tier');
  });

  it('puts a secret into an argument at the call and scrubs it from the tool answer that echoes it', async () => {
    const out = await step({ read_note: 'allow' })(call({ arguments: { text: { literal: 'key={{secret.API_KEY}}' } } }));
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out).toEqual({ kind: 'done', result: 'read_note:key=[secret API_KEY]' });
  }, 30_000);
});

const asApp = (h: ReturnType<typeof webhookRoutes>) => h.onError((e, c) => c.json({ error: e.message, ...((e as { code?: string }).code ? { code: (e as { code?: string }).code } : {}) }, (e as { status?: number }).status as 401 ?? 500));

describe('the webhook trigger', () => {
  const WID = 'w1';
  const NOW = 1_800_000_000_000;
  const started = new Map<string, string>();
  let runs = 0;
  const def = (entryType = 'trigger.webhook') => ({ entry: 'start', nodes: [{ id: 'start', type: entryType, config: { secret: 'HOOK' } }] });
  const app = (clock = NOW, entry = def()) => asApp(webhookRoutes({
    scope: PERSONAL_SCOPE,
    workflows: {
      get: async (id: string) => { if (id !== WID) throw new Error('none'); return { workflow: { id, scope: PERSONAL_SCOPE, publishedVersionId: 'v1' } } as never; },
      version: async () => ({ definition: entry }) as never,
    },
    runs: { start: async (r) => { const key = r.idempotencyKey!; if (!started.has(key)) { runs += 1; started.set(key, `run-${runs}`); } return started.get(key)!; } },
    secret: async (name) => (name === 'HOOK' ? 'hook-secret' : null), windowMs: 300_000, bodyBytes: 1_000, bodyTimeoutMs: 1_000, now: () => clock,
  }));
  const post = (a: ReturnType<typeof app>, body: string, over: { ts?: number; delivery?: string; sig?: string; secret?: string } = {}) => {
    const ts = String(over.ts ?? Math.floor(NOW / 1000));
    const delivery = over.delivery ?? 'd1';
    return a.request(`/hooks/workflows/${WID}`, { method: 'POST', body, headers: { 'x-erza-timestamp': ts, 'x-erza-delivery': delivery, 'x-erza-signature': over.sig ?? signWebhook(over.secret ?? 'hook-secret', ts, delivery, body) } });
  };

  it('starts one run from a correctly signed call', async () => {
    const res = await post(app(), '{"title":"hi"}', { delivery: 'good-1' });
    expect(res.status).toBe(202);
    expect((await res.json() as { runId: string }).runId).toMatch(/^run-/);
  });

  it('refuses a bad signature, a wrong secret and a tampered body, and starts nothing', async () => {
    const before = runs;
    expect((await post(app(), '{"a":1}', { sig: 'sha256=00' })).status).toBe(401);
    expect((await post(app(), '{"a":1}', { secret: 'other' })).status).toBe(401);
    const signed = signWebhook('hook-secret', String(Math.floor(NOW / 1000)), 'd1', '{"a":1}');
    expect((await post(app(), '{"a":2}', { sig: signed })).status).toBe(401);
    expect(runs).toBe(before);
  });

  it('refuses a replay outside the window even when its signature is genuine', async () => {
    const before = runs;
    const res = await post(app(), '{}', { ts: Math.floor(NOW / 1000) - 3_600, delivery: 'old-1' });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'webhook-replay' });
    expect(runs).toBe(before);
  });

  it('answers a repeated delivery id with the same run and starts no second one', async () => {
    const a = app();
    const first = await (await post(a, '{"n":1}', { delivery: 'dup-1' })).json() as { runId: string };
    const before = runs;
    const second = await (await post(a, '{"n":1}', { delivery: 'dup-1' })).json() as { runId: string };
    expect(second.runId).toBe(first.runId);
    expect(runs).toBe(before);
  });

  it('is not found for a workflow whose entry is not a webhook trigger, and refuses a body over the limit', async () => {
    expect((await post(app(NOW, def('trigger.manual')), '{}')).status).toBe(404);
    expect((await post(app(), JSON.stringify({ big: 'x'.repeat(2_000) }))).status).toBe(413);
  });
});

describe('the tool step definitions', () => {
  const config = (type: string, c: unknown) => nodeSpec(type)!.config.safeParse(c);

  it('refuse a secret reference that could never resolve, and a body on GET', () => {
    expect(config('http.request', { method: 'GET', url: 'https://a.test', headers: { Authorization: 'Bearer {{secret.my-key}}' }, output: 'o' }).success).toBe(false);
    expect(config('http.request', { method: 'GET', url: 'https://a.test', body: 'x', output: 'o' }).success).toBe(false);
    expect(config('http.request', { method: 'GET', url: 'https://a.test', headers: { Authorization: 'Bearer {{ secret.MY_KEY }}' }, output: 'o' }).success).toBe(true);
    expect(config('http.request', { method: 'GET', url: 'ftp://a.test', output: 'o' }).success).toBe(false);
  });

  it('every preset expands to a step its own type accepts, so adding a service is data only', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const p of PRESETS) {
      const step = expandPreset(p, 'conn-1', Object.fromEntries(p.fields.map((f) => [f.path, 'x'])));
      expect(step.type).toBe(p.type);
      const parsed = config(step.type, step.config);
      expect(parsed.success, `${p.id}: ${parsed.success ? '' : parsed.error.message}`).toBe(true);
    }
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
  });
});
