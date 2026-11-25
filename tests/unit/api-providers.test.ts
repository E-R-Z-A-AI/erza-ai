import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiProviders } from '../../server/src/features/api-providers/index.ts';
import { validProvider } from '../../server/src/features/api-providers/registry.ts';
import { modelsRequest, parseModels } from '../../server/src/features/api-providers/discovery.ts';
import { KeyVault, type DpapiRun } from '../../server/src/shared/vault.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

// Reversible stand-in for DPAPI: what the vault writes must not be the key itself.
const fakeDpapi = (): DpapiRun & { calls: string[] } => {
  const calls: string[] = [];
  const run = async (op: 'protect' | 'unprotect', base64: string) => {
    calls.push(op);
    return op === 'protect' ? Buffer.from(`sealed:${base64}`).toString('base64') : Buffer.from(base64, 'base64').toString().replace(/^sealed:/, '');
  };
  return Object.assign(run, { calls });
};

function setup(env: Record<string, string> = {}) {
  const dir = tempDir('providers');
  const config = loadConfig({ ...isolatedEnv(dir), ...env });
  const store = new Store(dir);
  return { dir, config, store };
}

afterEach(() => { vi.unstubAllGlobals(); delete process.env.TEST_PROVIDER_API_KEY; });

describe('model discovery', () => {
  it('builds the listing request per protocol', () => {
    const { config } = setup();
    expect(modelsRequest('openai-compatible', 'https://x.example/v1/', 'k', config)).toEqual({ url: 'https://x.example/v1/models', headers: { authorization: 'Bearer k' } });
    expect(modelsRequest('ollama', 'http://127.0.0.1:11434', undefined, config)).toEqual({ url: 'http://127.0.0.1:11434/api/tags', headers: {} });
    expect(modelsRequest('anthropic-compatible', 'https://api.anthropic.com', 'k', config)?.headers).toMatchObject({ 'x-api-key': 'k', 'anthropic-version': config.providerAnthropicVersion });
    expect(modelsRequest('whisper-cpp', 'http://127.0.0.1:8080', undefined, config)).toBeNull();
    expect(modelsRequest('systemone', 'https://api.typesafe.ai/', 'k', config)).toEqual({ url: 'https://api.typesafe.ai/v1/models', headers: { authorization: 'Bearer k' } });
  });

  it('parses each shape, sorted and without duplicates or junk', () => {
    expect(parseModels('openai-compatible', { object: 'list', data: [{ id: 'b' }, { id: 'a' }, { id: 'a' }, { nope: 1 }] }, 10)).toEqual(['a', 'b']);
    expect(parseModels('ollama', { models: [{ name: 'qwen3:8b', model: 'qwen3:8b' }] }, 10)).toEqual(['qwen3:8b']);
    expect(parseModels('anthropic-compatible', { data: [{ id: 'm1', display_name: 'M1' }], has_more: false }, 10)).toEqual(['m1']);
    expect(parseModels('openai-compatible', 'garbage', 10)).toEqual([]);
    expect(parseModels('systemone', { models: [{ name: 'jev-latest', description: 'd' }, 'jev-preview'] }, 10)).toEqual(['jev-latest', 'jev-preview']);
    expect(parseModels('systemone', { data: [{ id: 'jev-latest' }] }, 10)).toEqual(['jev-latest']);
  });

  it('asks a cloud provider only after consent, and hides the key in an error', async () => {
    const { config, store } = setup();
    process.env.TEST_PROVIDER_API_KEY = 'sk-provider-secret-123456789012345';
    const providers = new ApiProviders(config, store, fakeDpapi());
    const p = providers.registry.add({ label: 'Cloud', protocol: 'openai-compatible', baseUrl: 'https://llm.example/v1', key: { kind: 'env', name: 'TEST_PROVIDER_API_KEY' }, notes: '' });
    const fetch = vi.fn(async () => new Response(`bad key ${process.env.TEST_PROVIDER_API_KEY}`, { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    expect((await providers.models(p.id, true)).problem).toMatch(/Agree/);
    expect(fetch).not.toHaveBeenCalled();
    providers.registry.grant(p.id);
    const result = await providers.models(p.id, true);
    expect(result.problem).toMatch(/answered 401/);
    expect(result.problem).not.toContain('sk-provider-secret');
  });
});

describe('provider registry', () => {
  it('resets consent when the base URL moves to another host, keeps it otherwise', () => {
    const { config, store } = setup();
    const providers = new ApiProviders(config, store, fakeDpapi());
    const p = providers.registry.add({ label: 'A', protocol: 'openai-compatible', baseUrl: 'https://a.example/v1', key: { kind: 'none' }, notes: '' });
    providers.registry.grant(p.id);
    providers.registry.update(p.id, { ...p, baseUrl: 'https://a.example/v2' }, true);
    expect(providers.registry.consent(p.id)).not.toBeNull();
    providers.registry.update(p.id, { ...p, baseUrl: 'https://b.example/v1' }, true);
    expect(providers.registry.consent(p.id)).toBeNull();
  });
});

describe('key vault', () => {
  it('stores ciphertext only, decrypts in memory, replaces and deletes', async () => {
    const { config, store, dir } = setup();
    const run = fakeDpapi();
    const vault = new KeyVault(config, store, run, 'win32');
    await vault.put('p1', 'sk-very-secret');
    expect(fs.readFileSync(path.join(dir, 'api-provider-keys.json'), 'utf8')).not.toContain('sk-very-secret');
    expect(await new KeyVault(config, store, run, 'win32').get('p1')).toBe('sk-very-secret');
    await vault.put('p1', 'sk-replaced');
    expect(await vault.get('p1')).toBe('sk-replaced');
    vault.remove('p1');
    expect(vault.has('p1')).toBe(false);
    expect(await vault.get('p1')).toBeUndefined();
  });

  it('is unavailable off Windows or when DPAPI fails, and then refuses to store', async () => {
    const { config, store } = setup();
    expect(await new KeyVault(config, store, fakeDpapi(), 'linux').available()).toBe(false);
    const broken = new KeyVault(config, store, async () => { throw new Error('no'); }, 'win32');
    expect(await broken.available()).toBe(false);
    await expect(broken.put('p1', 'k')).rejects.toThrow(/ACC_VAULT_PASSPHRASE/);
  });

  it('seals keys under ACC_VAULT_PASSPHRASE off Windows, and a changed passphrase or a changed byte opens nothing', async () => {
    const { config, store, dir } = setup({ ACC_VAULT_PASSPHRASE: 'correct horse battery staple' });
    const vault = new KeyVault(config, store, undefined, 'linux');
    expect(await vault.available()).toBe(true);
    await vault.put('p1', 'sk-very-secret');
    const file = fs.readFileSync(path.join(dir, 'api-provider-keys.json'), 'utf8');
    expect(file).not.toContain('sk-very-secret');
    expect(await new KeyVault(config, store, undefined, 'linux').get('p1')).toBe('sk-very-secret');

    const other = setup({ ACC_VAULT_PASSPHRASE: 'another one' }).config;
    await expect(new KeyVault(other, store, undefined, 'linux').get('p1')).rejects.toThrow(/may have changed/);
    const sealed = (JSON.parse(file) as { keys: Record<string, { cipher: string }> }).keys.p1.cipher;
    const raw = Buffer.from(sealed.slice(3), 'base64');
    raw[raw.length - 1] ^= 1;
    store.writeJson('api-provider-keys.json', { keys: { p1: `p1:${raw.toString('base64')}` } });
    await expect(new KeyVault(config, store, undefined, 'linux').get('p1')).rejects.toThrow(/may have changed/);
  });
});

describe('migration of saved model settings', () => {
  it('groups identical addresses into one provider, keeps a copy, leaves environment defaults alone', () => {
    const { config, store } = setup({ ACC_MODEL_CHAT_ADAPTER: 'ollama', ACC_MODEL_CHAT_URL: 'http://127.0.0.1:11434', ACC_MODEL_CHAT_MODEL: 'm' });
    const at = '2026-01-01T00:00:00.000Z';
    store.writeJson('models.json', {
      settings: {
        embeddings: { adapter: 'openai-compatible', url: 'https://emb.example/v1', keyEnv: 'EMB_API_KEY', model: 'e', dimensions: 4 },
        ocr: { adapter: 'openai-compatible', url: 'https://emb.example/v1/', keyEnv: 'EMB_API_KEY', model: 'o' },
      },
      consent: { embeddings: { at, host: 'emb.example' } },
    });
    const models = new ModelServices(config, store, () => {});
    const list = models.providers.registry.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ protocol: 'openai-compatible', baseUrl: 'https://emb.example/v1', key: { kind: 'env', name: 'EMB_API_KEY' } });
    expect(models.settings.effective('embeddings')).toMatchObject({ providerId: list[0]!.id, url: 'https://emb.example/v1', model: 'e', dimensions: 4 });
    expect(models.settings.effective('ocr').providerId).toBe(list[0]!.id);
    // Only embeddings had agreed: the shared provider gets no consent, so ocr does not gain it.
    expect(models.settings.consent('ocr')).toBeNull();
    expect(models.settings.consent('embeddings')).toBeNull();
    expect(models.settings.effective('chat').providerId).toBe('');
    expect(store.readJson('models.before-providers.json', null)).toMatchObject({ settings: { embeddings: { url: 'https://emb.example/v1' } } });
    // A second start finds nothing left to migrate.
    expect(new ModelServices(config, store, () => {}).providers.registry.list()).toHaveLength(1);
  });

  it('moves consent only when every category in the group agreed to that host', () => {
    const { config, store } = setup();
    const at = '2026-01-01T00:00:00.000Z';
    store.writeJson('models.json', {
      settings: {
        embeddings: { adapter: 'openai-compatible', url: 'https://emb.example/v1', model: 'e', dimensions: 4 },
        ocr: { adapter: 'openai-compatible', url: 'https://emb.example/v1', model: 'o' },
      },
      consent: { embeddings: { at, host: 'emb.example' }, ocr: { at: '2026-02-01T00:00:00.000Z', host: 'emb.example' } },
    });
    const models = new ModelServices(config, store, () => {});
    expect(models.settings.consent('ocr')).toBe(at);
  });

  it('reuses the provider it made when models.json was not rewritten before a crash', () => {
    const { config, store } = setup();
    const saved = { settings: { ocr: { adapter: 'openai-compatible', url: 'https://ocr.example/v1', model: 'o' } }, consent: {} };
    store.writeJson('models.json', saved);
    new ModelServices(config, store, () => {});
    store.writeJson('models.json', saved);
    const again = new ModelServices(config, store, () => {});
    expect(again.providers.registry.list()).toHaveLength(1);
    expect(again.settings.effective('ocr').providerId).toBe(again.providers.registry.list()[0]!.id);
  });

  it.skipIf(process.platform !== 'win32')('a category on a stored-key provider sends the decrypted key and never writes it', async () => {
    const { config, store, dir } = setup({ ACC_PROVIDER_LOCAL_HOSTS: '127.0.0.1:9' });
    const providers = new ApiProviders(config, store, fakeDpapi());
    const models = new ModelServices(config, store, () => {}, providers);
    const p = providers.registry.add({ label: 'Local', protocol: 'ollama', baseUrl: 'http://127.0.0.1:9', key: { kind: 'none' }, notes: '' });
    await providers.vault.put(p.id, 'sk-stored-secret');
    providers.registry.setKey(p.id, { kind: 'stored' });
    models.settings.save('embeddings', { providerId: p.id, model: 'm', dimensions: 1 });
    const calls: Record<string, string>[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { headers: Record<string, string> }) => { calls.push(init.headers); return new Response(JSON.stringify({ embeddings: [[1]] })); });
    await models.embeddings()!.embed(['x'], 'query');
    expect(calls[0]!.authorization).toBe('Bearer sk-stored-secret');
    models.meter.flush();
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).not.toContain('sk-stored-secret');
  });
});

describe('provider keys', () => {
  const cloud = { label: 'C', protocol: 'openai-compatible', baseUrl: 'https://llm.example/v1' } as const;

  it('takes only environment names that look like a provider key and are not ERZA\'s own', () => {
    const { config } = setup();
    for (const name of ['OPENAI_API_KEY', 'HF_TOKEN']) expect(validProvider({ ...cloud, key: { kind: 'env', name } }, config).key).toEqual({ kind: 'env', name });
    for (const name of ['ACC_DATA_DIR', 'ACC_SESSION_TOKEN', 'ERZA_PROJECT_API_KEY', 'PATH', 'USERPROFILE', 'openai_api_key', 'MY_SECRET']) expect(() => validProvider({ ...cloud, key: { kind: 'env', name } }, config), name).toThrow(/not allowed/);
    const loose = setup({ ACC_PROVIDER_KEY_ENV_PATTERN: '^MY_' }).config;
    expect(validProvider({ ...cloud, key: { kind: 'env', name: 'MY_SECRET' } }, loose).key.kind).toBe('env');
  });

  it('refuses a link-local or metadata base URL', () => {
    const { config } = setup();
    for (const baseUrl of ['http://169.254.169.254/latest', 'http://[fe80::1]/v1', 'http://metadata.google.internal/', 'http://100.100.100.200/']) expect(() => validProvider({ ...cloud, baseUrl }, config), baseUrl).toThrow(/metadata/);
  });

  it('is sent only to a consented host, or a local server the configuration names', async () => {
    const { config, store } = setup();
    process.env.TEST_PROVIDER_API_KEY = 'sk-test-0123456789';
    const providers = new ApiProviders(config, store, fakeDpapi());
    const remote = providers.registry.add({ ...cloud, key: { kind: 'env', name: 'TEST_PROVIDER_API_KEY' }, notes: '' });
    await expect(providers.key(remote)).rejects.toThrow(/Agree to send/);
    providers.registry.grant(remote.id);
    expect(await providers.key(remote)).toBe('sk-test-0123456789');
    const named = providers.registry.add({ ...cloud, baseUrl: 'http://127.0.0.1:11434', key: { kind: 'env', name: 'TEST_PROVIDER_API_KEY' }, notes: '' });
    expect(await providers.key(named)).toBe('sk-test-0123456789');
    const other = providers.registry.add({ ...cloud, baseUrl: 'http://127.0.0.1:9999', key: { kind: 'env', name: 'TEST_PROVIDER_API_KEY' }, notes: '' });
    await expect(providers.key(other)).rejects.toThrow(/ACC_PROVIDER_LOCAL_HOSTS/);
    const evil = providers.registry.add({ ...cloud, key: { kind: 'env', name: 'ACC_DATA_DIR' }, notes: '' });
    providers.registry.grant(evil.id);
    await expect(providers.key(evil)).rejects.toThrow(/not allowed/);
  });

  it('does not follow a redirect while a key is attached', async () => {
    const { config, store } = setup();
    process.env.TEST_PROVIDER_API_KEY = 'sk-test-0123456789';
    const providers = new ApiProviders(config, store, fakeDpapi());
    const p = providers.registry.add({ ...cloud, key: { kind: 'env', name: 'TEST_PROVIDER_API_KEY' }, notes: '' });
    providers.registry.grant(p.id);
    const fetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }));
    vi.stubGlobal('fetch', fetch);
    expect((await providers.models(p.id, true)).problem).toMatch(/answered 302/);
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'manual' }));
  });
});
