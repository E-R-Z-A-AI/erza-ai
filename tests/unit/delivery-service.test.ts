import http from 'node:http';
import type net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { DeliveryService, DeliveryStore } from '../../server/src/features/delivery/index.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { egressFetch } from '../../server/src/shared/net-guard/index.ts';
import { tempDir } from '../support/fixture.ts';

const COUNTS = { day: '2026-11-20', release: 2, conversations: 3, messages: 10, answered: 6, notFound: 2, guardRefused: { topics: 1 }, limited: 0, failed: 1, tokens: { 'fake-model': { input: 2_000_000, output: 100_000 } }, thumbs: { up: 1, down: 1 }, latencyP50Ms: 800, latencyP95Ms: 2_000 };
const servers: http.Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); } });

async function runner(answer: (req: http.IncomingMessage) => { status?: number; body: string }): Promise<{ url: string; seen: (string | undefined)[] }> {
  const seen: (string | undefined)[] = [];
  const server = http.createServer((req, res) => { seen.push(req.headers.authorization); const a = answer(req); res.writeHead(a.status ?? 200, { 'content-type': 'application/json' }).end(a.body); });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, seen };
}

function world(egressPrivateHosts = ['127.0.0.1']) {
  const databases = new DatabaseProviders({ dataDir: tempDir('delivery-data'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  const secrets = new Map<string, string>();
  const audits: { action: string; detail: string; outcome: string }[] = [];
  const service = new DeliveryService({
    store: new DeliveryStore(databases), audit: (n) => audits.push({ action: n.action, detail: n.detail ?? '', outcome: n.outcome }),
    vault: { put: async (r, v) => { secrets.set(r, v); }, resolve: async (r) => secrets.get(r) ?? null, remove: (r) => { secrets.delete(r); } },
    fetch: egressFetch({ egressPrivateHosts, egressDnsTimeoutMs: 5_000, port: 4517, runnerAdminPort: 4591 }), plainHttpHosts: ['127.0.0.1'],
    priceOf: (m) => (m === 'fake-model' ? { inPerM: 1, outPerM: 5 } : null),
    pull: { timeoutMs: 5_000, bytes: 2_000 }, feedback: { maxItems: 10, chars: 500 }, nameChars: 40,
  });
  const deployment = async (url: string, token?: string) => {
    const client = await service.addClient('Acme');
    return service.addDeployment({ clientId: client.id, workflowId: 'wf-1', audience: 'acme', url, mode: 'client-account', ...(token ? { usageToken: token } : {}) });
  };
  return { service, secrets, audits, deployment };
}

describe('clients and deployments', () => {
  it('keeps the usage token in the vault only and refuses plain http to a host that is not listed', async () => {
    const w = world();
    const d = await w.deployment('http://127.0.0.1:1', 'usage-token-123');
    expect(d).toMatchObject({ audience: 'acme', hasUsageToken: true, url: 'http://127.0.0.1:1' });
    const overview = JSON.stringify(await w.service.overview());
    expect(overview).not.toContain('usage-token-123');
    expect([...w.secrets.values()]).toEqual(['usage-token-123']);
    const client = (await w.service.overview()).clients[0]!;
    await expect(w.service.addDeployment({ clientId: client.id, audience: 'acme', url: 'http://chat.example.com', mode: 'client' })).rejects.toThrow(/use https/);
    await expect(w.service.addDeployment({ clientId: client.id, audience: 'acme', url: 'https://chat.example.com', mode: 'pooled' })).rejects.toThrow(/mode/);
    await expect(w.service.removeClient(client.id)).rejects.toThrow(/deployments first/);
    await w.service.removeDeployment(d.id);
    expect(w.secrets.size).toBe(0);
  });
});

describe('reading usage (AC-38)', () => {
  it('reads /usage with the usage token through the egress guard, keeps the counts and works out the cost', async () => {
    const r = await runner(() => ({ body: JSON.stringify(COUNTS) }));
    const w = world();
    const d = await w.deployment(r.url, 'usage-token-123');
    const day = await w.service.pull(d.id);
    expect(r.seen).toEqual(['Bearer usage-token-123']);
    expect(day).toMatchObject({ day: '2026-11-20', release: 2, costUsd: 2.5 });
    expect((await w.service.detail(d.id)).usage).toHaveLength(1);
    expect(w.audits.at(-1)).toMatchObject({ action: 'delivery.usage-pulled', outcome: 'ok' });
    expect(w.audits.at(-1)!.detail).not.toContain('usage-token-123');
  });

  it('refuses a response with a field outside the schema, one over the byte cap, and a deployment without a token', async () => {
    const extra = await runner(() => ({ body: JSON.stringify({ ...COUNTS, lastMessage: 'a visitor wrote this' }) }));
    const w = world();
    await expect(w.service.pull((await w.deployment(extra.url, 't1')).id)).rejects.toThrow(/other than counts/);
    const text = await runner(() => ({ body: JSON.stringify({ ...COUNTS, tokens: { 'fake-model': { input: 'many', output: 1 } } }) }));
    await expect(w.service.pull((await w.deployment(text.url, 't2')).id)).rejects.toThrow(/other than counts/);
    const big = await runner(() => ({ body: JSON.stringify({ ...COUNTS, guardRefused: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`rule${i}`, 1])) }) }));
    await expect(w.service.pull((await w.deployment(big.url, 't3')).id)).rejects.toThrow(/larger than 2000 bytes/);
    await expect(w.service.pull((await w.deployment(big.url)).id)).rejects.toThrow(/no usage token/);
    expect(w.audits.filter((a) => a.outcome === 'refused')).toHaveLength(3);
  });

  it('refuses a private address that ACC_EGRESS_PRIVATE_HOSTS does not list', async () => {
    const r = await runner(() => ({ body: JSON.stringify(COUNTS) }));
    const w = world([]);
    const d = await w.deployment(r.url, 'usage-token-123');
    await expect(w.service.pull(d.id)).rejects.toThrow(/private address/);
    expect(r.seen).toEqual([]);
  });
});

const FILE = {
  format: 'erza-delivery-feedback', version: 1, audience: 'acme', release: 2, exportedAt: '2026-11-20T10:00:00.000Z',
  items: [
    { kind: 'not-found', question: 'Do you ship to Amman? write to me@example.com', answer: null, day: '2026-11-20' },
    { kind: 'thumbs-down', question: 'What is the refund window?', answer: 'Ninety days, key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789', day: '2026-11-20' },
    { kind: 'not-found', question: 'Do you ship to Amman? write to me@example.com', answer: null, day: '2026-11-20' },
  ],
};

describe('importing feedback (AC-39)', () => {
  it('masks again, makes draft eval cases and a missing-knowledge list, and changes no workflow', async () => {
    const w = world();
    const d = await w.deployment('https://chat.example.com');
    const f = await w.service.importFeedback(d.id, FILE);
    const text = JSON.stringify(f);
    expect(text).not.toContain('me@example.com');
    expect(text).not.toContain('sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789');
    expect(f.missing).toHaveLength(1);
    expect(f.drafts).toEqual([
      { kind: 'answer', name: expect.stringMatching(/^feedback: Do you ship to Amman/), turns: [expect.stringContaining('Do you ship to Amman?')], expect: { found: true } },
      { kind: 'answer', name: 'feedback: What is the refund window?', turns: ['What is the refund window?'], expect: { found: true } },
    ]);
    expect((await w.service.detail(d.id)).feedback).toHaveLength(1);
    expect(w.audits.at(-1)).toMatchObject({ action: 'delivery.feedback-imported', outcome: 'ok' });
    expect(w.audits.at(-1)!.detail).not.toContain('Amman');
  });

  it('refuses a file for another deployment, an unknown field, too many items and over-long text', async () => {
    const w = world();
    const d = await w.deployment('https://chat.example.com');
    await expect(w.service.importFeedback(d.id, { ...FILE, audience: 'other' })).rejects.toThrow(/not from this deployment/);
    await expect(w.service.importFeedback(d.id, { ...FILE, conversations: [] })).rejects.toThrow(/not a feedback file/);
    await expect(w.service.importFeedback(d.id, { ...FILE, items: Array.from({ length: 11 }, () => FILE.items[0]) })).rejects.toThrow(/not a feedback file/);
    await expect(w.service.importFeedback(d.id, { ...FILE, items: [{ ...FILE.items[0], question: 'x'.repeat(501) }] })).rejects.toThrow(/not a feedback file/);
    expect((await w.service.detail(d.id)).feedback).toHaveLength(0);
  });
});
