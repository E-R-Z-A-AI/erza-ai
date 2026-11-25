import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { McpSignIn } from '../../server/src/features/mcp/oauth.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { SecretVault } from '../../server/src/features/access/index.ts';
import { KeyVault, type DpapiRun } from '../../server/src/shared/vault.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const sealed: DpapiRun = async (op, base64) => (op === 'protect' ? Buffer.from(`sealed:${base64}`).toString('base64') : Buffer.from(base64, 'base64').toString().replace(/^sealed:/, ''));

// A minimal OAuth server for an MCP resource: discovery, dynamic registration, and a token endpoint that checks PKCE.
async function authServer(opts: { expiresIn: number }) {
  const seen: { grants: string[]; challenge: string | null } = { grants: [], challenge: null };
  let base = '';
  const server = http.createServer((req, res) => {
    const json = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const url = new URL(req.url ?? '/', base);
      if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
      if (url.pathname.startsWith('/.well-known/oauth-authorization-server') || url.pathname.startsWith('/.well-known/openid-configuration')) {
        return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
      }
      if (url.pathname === '/register') return json(201, { ...JSON.parse(raw), client_id: 'client-1' });
      if (url.pathname === '/token') {
        const form = new URLSearchParams(raw);
        seen.grants.push(form.get('grant_type') ?? '');
        if (form.get('grant_type') === 'authorization_code') {
          const verifier = form.get('code_verifier') ?? '';
          if (form.get('code') !== 'good' || createHash('sha256').update(verifier).digest('base64url') !== seen.challenge) return json(400, { error: 'invalid_grant' });
          return json(200, { access_token: 'access-1', token_type: 'Bearer', expires_in: opts.expiresIn, refresh_token: 'refresh-1' });
        }
        if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'refresh-1') return json(200, { access_token: 'access-2', token_type: 'Bearer', expires_in: 3600, refresh_token: 'refresh-1' });
        return json(400, { error: 'invalid_grant' });
      }
      json(404, { error: 'not found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { while (closers.length) await closers.pop()!(); });

function setup(platform: string) {
  const dir = tempDir('mcp-oauth');
  const config = loadConfig({ ...isolatedEnv(dir), ACC_MCP_TOKEN_REFRESH_MS: '120000' });
  const store = new Store(dir);
  return { dir, signIn: new McpSignIn(config, store, new KeyVault(config, store, sealed, platform, 'mcp-oauth-keys.json'), fetch) };
}

describe('MCP sign-in', () => {
  it('registers, sends the person to sign in, exchanges the code with PKCE, and keeps the token out of plain text', async () => {
    const srv = await authServer({ expiresIn: 3600 });
    closers.push(srv.close);
    const { dir, signIn } = setup('win32');
    const to = new URL((await signIn.start('c1', `${srv.base}/mcp`))!);
    expect(to.origin + to.pathname).toBe(`${srv.base}/authorize`);
    expect(to.searchParams.get('client_id')).toBe('client-1');
    expect(to.searchParams.get('redirect_uri')).toBe(signIn.redirectUrl);
    srv.seen.challenge = to.searchParams.get('code_challenge');
    const state = to.searchParams.get('state')!;

    expect(signIn.signedIn('c1')).toBe(false);
    expect(await signIn.finish(state, 'good')).toBe('c1');
    expect(signIn.signedIn('c1')).toBe(true);
    expect(await signIn.headers('c1', `${srv.base}/mcp`)).toEqual({ Authorization: 'Bearer access-1' });
    expect(fs.readFileSync(path.join(dir, 'mcp-oauth-keys.json'), 'utf8')).not.toContain('access-1');

    await expect(signIn.finish(state, 'good')).rejects.toThrow(/expired or was already used/);
    await signIn.signOut('c1');
    expect(signIn.signedIn('c1')).toBe(false);
    expect(await signIn.headers('c1', `${srv.base}/mcp`)).toEqual({});
  });

  it('renews a token close to expiring with its refresh token, and refuses a code without the right verifier', async () => {
    const srv = await authServer({ expiresIn: 60 });
    closers.push(srv.close);
    const { signIn } = setup('linux');
    const first = new URL((await signIn.start('c2', `${srv.base}/mcp`))!);
    srv.seen.challenge = 'not-the-challenge';
    await expect(signIn.finish(first.searchParams.get('state')!, 'good')).rejects.toThrow();
    expect(signIn.signedIn('c2')).toBe(false);

    const again = new URL((await signIn.start('c2', `${srv.base}/mcp`))!);
    srv.seen.challenge = again.searchParams.get('code_challenge');
    await signIn.finish(again.searchParams.get('state')!, 'good');
    // 60 s left is inside the 120 s margin, so the first use renews it.
    expect(await signIn.headers('c2', `${srv.base}/mcp`)).toEqual({ Authorization: 'Bearer access-2' });
    expect(srv.seen.grants.at(-1)).toBe('refresh_token');
  });
});

describe('a signed-in connection in a session', () => {
  it('is given the bridge address, with no token or header in the launch details', async () => {
    const { McpConnections } = await import('../../server/src/features/mcp/connections.ts');
    const dir = tempDir('mcp-relay');
    const config = loadConfig({ ...isolatedEnv(dir), ACC_MCP_SECRETS_NO_VAULT: 'plain' });
    const fakeAuth = { signedIn: () => true, headers: async () => ({ Authorization: 'Bearer secret-token' }) };
    const connections = new McpConnections(config, new Store(dir), () => [], () => null, null, fakeAuth, null, fetch);
    const added = await connections.add({ name: 'notes', url: 'https://mcp.example.test/mcp', headers: { 'X-Api-Key': 'stored-value' } });
    const { specs } = await connections.specs([added.id], 'p1');
    expect(specs[0].spec).toMatchObject({ transport: 'http', headers: { Authorization: 'Bearer secret-token', 'X-Api-Key': 'stored-value' } });
    const given = connections.forSession(added.id, specs[0].spec);
    expect(given).toMatchObject({ name: 'notes', transport: 'http', url: `http://127.0.0.1:${config.port}/api/mcp-bridge/${added.id}`, headers: {}, viaBridge: added.id, upstream: 'remote' });
    expect(JSON.stringify(given)).not.toMatch(/secret-token|stored-value|mcp\.example/);
  });
});

describe('header secrets of an added connection', () => {
  const make = async (platform: string, noVault = 'plain') => {
    const { McpConnections } = await import('../../server/src/features/mcp/connections.ts');
    const dir = tempDir('mcp-headers');
    const config = loadConfig({ ...isolatedEnv(dir), ACC_MCP_SECRETS_NO_VAULT: noVault });
    const store = new Store(dir);
    const vault = new SecretVault(new KeyVault(config, store, sealed, platform, 'mcp-secret-keys.json'));
    return { dir, store, connections: () => new McpConnections(config, store, () => [], () => null, null, null, vault, fetch) };
  };
  const plainFile = (dir: string) => path.join(dir, 'mcp-secrets.json');

  it('are kept in the vault, never in the clear, and reach the session spec', async () => {
    const { dir, connections } = await make('win32');
    const added = await connections().add({ name: 'notes', url: 'https://mcp.example.test/mcp', headers: { Authorization: 'Bearer letmein' } });
    expect(fs.existsSync(plainFile(dir)) ? fs.readFileSync(plainFile(dir), 'utf8') : '').not.toContain('letmein');
    expect(fs.readFileSync(path.join(dir, 'mcp-secret-keys.json'), 'utf8')).not.toContain('letmein');
    const { specs } = await connections().specs([added.id], 'p1');
    expect(JSON.stringify(specs[0].spec)).toContain('letmein');
  });

  it('move into the vault when they were written in the clear before', async () => {
    const { dir, store, connections } = await make('win32');
    const added = await (await make('linux')).connections().add({ name: 'notes', url: 'https://mcp.example.test/mcp' });
    store.writeJson('mcp-connections.json', { connections: [{ id: added.id, name: 'notes', transport: 'http', url: 'https://mcp.example.test/mcp' }], trusted: [] });
    store.writeJson('mcp-secrets.json', { [added.id]: { Authorization: 'Bearer old' } });
    const { specs } = await connections().specs([added.id], 'p1');
    expect(JSON.stringify(specs[0].spec)).toContain('Bearer old');
    expect(fs.readFileSync(plainFile(dir), 'utf8')).not.toContain('old');
  });

  it('stay in the owner-only file where there is no vault and the person chose plain, and the connection says so', async () => {
    const { dir, connections } = await make('linux');
    const added = await connections().add({ name: 'notes', url: 'https://mcp.example.test/mcp', headers: { Authorization: 'Bearer plain' } });
    expect(fs.readFileSync(plainFile(dir), 'utf8')).toContain('plain');
    expect(added.secretsInClear).toBe(true);
  });

  it('are not saved with no vault until the person chooses, and the refusal names the choices', async () => {
    const { dir, connections } = await make('linux', 'ask');
    await expect(connections().add({ name: 'notes', url: 'https://mcp.example.test/mcp', headers: { Authorization: 'Bearer nope' } })).rejects.toMatchObject({ status: 409, code: 'mcp-secret-no-vault', message: expect.stringMatching(/ACC_VAULT_PASSPHRASE.*plain.*refuse/) });
    expect(fs.existsSync(plainFile(dir)) ? fs.readFileSync(plainFile(dir), 'utf8') : '').not.toContain('nope');
    expect(await connections().add({ name: 'open', url: 'https://mcp.example.test/open' })).toMatchObject({ name: 'open' });
  });

  it('are never saved with no vault when the person chose refuse', async () => {
    const { connections } = await make('linux', 'refuse');
    await expect(connections().add({ name: 'notes', url: 'https://mcp.example.test/mcp', headers: { Authorization: 'Bearer nope' } })).rejects.toThrow(/refuse/);
  });
});

describe('the secret vault', () => {
  it('keeps no header secret in any JSON file and records the key id beside each ciphertext (AC-6)', async () => {
    const { McpConnections } = await import('../../server/src/features/mcp/connections.ts');
    const dir = tempDir('mcp-vault');
    const config = loadConfig(isolatedEnv(dir));
    const store = new Store(dir);
    const vault = new SecretVault(new KeyVault(config, store, sealed, 'win32', 'mcp-secret-keys.json'));
    const added = await new McpConnections(config, store, () => [], () => null, null, null, vault, fetch).add({ name: 'notes', url: 'https://mcp.example.test/mcp', headers: { Authorization: 'Bearer hunter2' } });
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).not.toContain('hunter2');
    expect(vault.keyId(added.id, { kind: 'personal', id: 'owner' })).toBe('dpapi-current-user');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'mcp-secret-keys.json'), 'utf8')).keys[added.id]).toMatchObject({ keyId: 'dpapi-current-user' });
    expect(await vault.resolve(added.id, { kind: 'client', id: 'x' })).toBeNull();
  });
});
