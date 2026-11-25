import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadCatalog } from '../../server/src/features/models/index.ts';
import { bareModelId, fetchGeminiModels, parseGeminiModels, parseXaiModels, VendorModels } from '../../server/src/features/models/vendor-models.ts';
import { vendorModelList } from '../../server/src/features/sessions/providers/vendor-model-list.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const fixture = (name: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'cli-agents', name), 'utf8'));
const config = () => loadConfig({ ...isolatedEnv(tempDir('vendor')) });

afterEach(() => vi.unstubAllGlobals());

describe('vendor model lists', () => {
  it('strips the models/ prefix both Gemini endpoints use', () => {
    expect(bareModelId('models/gemini-4-argon')).toBe('gemini-4-argon');
    expect(bareModelId('grok-4.7')).toBe('grok-4.7');
  });

  it('reads the native Gemini list: bare ids, context, and which models are not agents', () => {
    const { models, next } = parseGeminiModels(fixture('gemini-models-native.json'));
    expect(next).toBe('page-2');
    expect(models.map((m) => m.id)).toEqual(['gemini-4-argon', 'gemini-5-future-flash', 'gemini-3.8-flash-tts', 'gemini-embedding-2', 'imagen-4.0-generate']);
    expect(models.find((m) => m.id === 'gemini-5-future-flash')).toMatchObject({ contextTokens: 2097152, toolCalling: true });
    expect(models.find((m) => m.id === 'gemini-3.8-flash-tts')?.toolCalling).toBe(false);
    expect(models.find((m) => m.id === 'gemini-embedding-2')?.toolCalling).toBe(false);
  });

  it('reads xAI prices in cents per 100M tokens as dollars per million, and effort levels', () => {
    const [known, free] = parseXaiModels(fixture('xai-language-models.json'));
    expect(known).toMatchObject({ id: 'grok-4.7', contextTokens: null, effort: ['low', 'medium', 'high', 'xhigh'], price: { inPerM: 2, outPerM: 6 } });
    expect(free?.price).toBeNull();
    expect(parseXaiModels({ nope: 1 })).toEqual([]);
  });

  it('follows Gemini pages and sends the key in a header, not the address', async () => {
    const calls: { url: string; key: string | undefined }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, key: init.headers['x-goog-api-key'] });
      return new Response(JSON.stringify(url.includes('pageToken=page-2') ? fixture('gemini-models-native-page2.json') : fixture('gemini-models-native.json')));
    }));
    const models = await fetchGeminiModels('https://example.test/v1beta/', 'secret', 1000, 100);
    expect(models.map((m) => m.id)).toContain('gemini-3.5-flash-lite');
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.key === 'secret' && !c.url.includes('secret'))).toBe(true);
  });

  it('keeps a failure as a problem without the key in it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('boom secret-key'); }));
    const vendors = new VendorModels();
    const snap = await vendors.refresh('xai', config(), { XAI_API_KEY: 'secret-key' });
    expect(snap.models).toEqual([]);
    expect(snap.problem).toContain('boom');
    expect(snap.problem).not.toContain('secret-key');
    expect((await vendors.refresh('gemini', config(), {})).problem).toContain('GEMINI_API_KEY is not set');
  });
});

describe('catalog merge with discovery', () => {
  it('adds an unknown discovered model with the metadata the provider gave, marked discovered', () => {
    const { models } = parseGeminiModels(fixture('gemini-models-native.json'));
    const { entries } = loadCatalog(config(), models);
    expect(entries.find((e) => e.id === 'gemini-5-future-flash')).toMatchObject({ source: 'discovered', contextTokens: 2097152, provider: 'gemini' });
    expect(entries.find((e) => e.id === 'gemini-4-argon')?.source).not.toBe('discovered');
  });

  it('treats an OpenAI-compatible id with the models/ prefix as the catalog entry it names', () => {
    const { entries } = loadCatalog(config(), [{ provider: 'gemini', id: 'models/gemini-4-argon', local: false }, { provider: 'gemini', id: 'models/gemini-7-new', local: false }]);
    expect(entries.filter((e) => e.id === 'gemini-4-argon')).toHaveLength(1);
    expect(entries.some((e) => e.id === 'models/gemini-7-new')).toBe(false);
    expect(entries.find((e) => e.id === 'gemini-7-new')?.source).toBe('discovered');
  });

  it('ships the current Gemini and Grok generations, and only runnable ids for the CLIs', () => {
    const { entries } = loadCatalog(config());
    const cli = (rt: string) => entries.filter((e) => (e.runtimes as string[]).includes(rt)).map((e) => e.id);
    expect(cli('gemini')).toEqual(expect.arrayContaining(['gemini-4-carbon', 'gemini-3.8-flash', 'gemini-3.1-pro-preview', 'gemini-2.5-flash-lite']));
    expect(cli('grok')).toEqual(expect.arrayContaining(['grok-4.7', 'grok-4.3', 'grok-build-0.1']));
    expect(cli('gemini')).not.toContain('gemini-embedding-2');
    expect(entries.find((e) => e.id === 'gemini-embedding-2')).toBeDefined();
    expect(entries.find((e) => e.id === 'gemini-3.8-flash')?.contextTokens).toBeNull();
  });
});

describe('runtime model list', () => {
  it('lists the catalog, then what the provider adds as discovered, then the configured ones, without repeats', () => {
    const entries = loadCatalog(config()).entries;
    const snapshot = { models: parseGeminiModels(fixture('gemini-models-native.json')).models, problem: null, at: 'now' };
    const list = vendorModelList({ runtime: 'gemini', catalog: entries, snapshot, configured: ['my-tuned', 'gemini-4-argon'], keyEnv: 'GEMINI_API_KEY' });
    const ids = list.models.map((m) => m.id);
    expect(ids.indexOf('gemini-4-carbon')).toBeLessThan(ids.indexOf('gemini-5-future-flash'));
    expect(list.models.find((m) => m.id === 'gemini-5-future-flash')?.description).toContain('Discovered');
    expect(ids).toContain('my-tuned');
    expect(ids).not.toContain('gemini-3.8-flash-tts');
    expect(ids).not.toContain('gemini-embedding-2');
    expect(new Set(ids).size).toBe(ids.length);
    expect(list.problem).toBeNull();
  });

  it('still lists the catalog with a reason when no key lets it ask the provider', () => {
    const list = vendorModelList({ runtime: 'grok', catalog: loadCatalog(config()).entries, snapshot: { models: [], problem: null, at: null }, configured: [], keyEnv: 'XAI_API_KEY' });
    expect(list.models.map((m) => m.id)).toContain('grok-4.7');
    expect(list.problem).toContain('XAI_API_KEY is not set');
  });
});
