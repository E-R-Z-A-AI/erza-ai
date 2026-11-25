import { afterEach, describe, expect, it, vi } from 'vitest';
import { modelDown, type ChatPlace } from '../../server/src/features/assistant/answer.ts';
import { Catalog } from '../../server/src/features/assistant/catalog.ts';
import { decide } from '../../server/src/features/assistant/decide.ts';
import { ModelCallError, failureOf, type ChatService } from '../../server/src/features/models/index.ts';
import { createGateway } from '../../server/src/features/models/gateway.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const catalog = new Catalog({ projects: [{ id: 'p1', name: 'Backend' }], skills: [], schedules: [] }, 40);
const options = { threshold: 0.7, timeoutMs: 1_000, maxTokens: 200 };
const chat = (complete: ChatService['complete']): ChatService => ({ id: 'test-model', complete });
const LOCAL_OLLAMA: ChatPlace = { local: true, ollama: true, server: null };
const AR = 'كم مشروع عندنا؟';
afterEach(() => vi.unstubAllGlobals());

describe('a Chat model that does not answer', () => {
  it('is told apart from a reply that was not a decision', async () => {
    expect((await decide(chat(() => Promise.reject(new Error('boom'))), 'how many projects?', catalog, null, options)).fallback).toBe('unavailable');
    expect((await decide(chat(() => Promise.resolve('not json')), 'how many projects?', catalog, null, options)).fallback).toBe('failed');
  });

  it('a routing timeout leads to the timeout words, whatever error the transport threw', async () => {
    const slow = chat((_m, o) => new Promise((_r, reject) => { o?.signal?.addEventListener('abort', () => reject(new Error('127.0.0.1 could not be reached: aborted'))); }));
    const decided = await decide(slow, 'how many projects?', catalog, null, { ...options, timeoutMs: 50 });
    expect(decided).toMatchObject({ fallback: 'unavailable', failure: 'timeout' });
    const said = modelDown('how many projects?', 'ollama:qwen', decided.failure, LOCAL_OLLAMA).text;
    expect(said).toMatch(/did not answer in time.*may still be loading/);
    expect(said).not.toMatch(/key/i);
    expect(modelDown(AR, 'ollama:qwen', decided.failure, LOCAL_OLLAMA).text).toContain('قيد التحميل');
  });

  it('carries the kind the model service gave', async () => {
    expect((await decide(chat(() => Promise.reject(new ModelCallError('401', 'auth'))), 'x', catalog, null, options)).failure).toBe('auth');
    expect((await decide(chat(() => Promise.reject(new ModelCallError('down', 'unreachable'))), 'x', catalog, null, options)).failure).toBe('unreachable');
  });

  it('names the key only when the key or sign-in was refused, in English and Arabic', () => {
    for (const failure of ['timeout', 'unreachable', 'other'] as const) {
      expect(modelDown('hi', 'm', failure, LOCAL_OLLAMA).text).not.toMatch(/key/i);
      expect(modelDown(AR, 'm', failure, LOCAL_OLLAMA).text).not.toContain('مفتاح');
    }
    expect(modelDown('hi', 'm', 'auth').text).toMatch(/key or sign-in was not accepted.*Models page/);
    expect(modelDown(AR, 'm', 'auth').text).toMatch(/مفتاحه.*Models/);
  });

  it('says Ollama is not running, and whether it could be started or is not installed', () => {
    expect(modelDown('hi', 'm', 'unreachable', LOCAL_OLLAMA).text).toMatch(/Ollama is not running on this computer and could not be started/);
    expect(modelDown(AR, 'm', 'unreachable', LOCAL_OLLAMA).text).toMatch(/Ollama لا يعمل.*تعذّر تشغيله/);
    expect(modelDown('hi', 'm', 'unreachable', { ...LOCAL_OLLAMA, server: 'not-installed' }).text).toMatch(/not installed.*Install Ollama/);
    expect(modelDown(AR, 'm', 'unreachable', { ...LOCAL_OLLAMA, server: 'not-installed' }).text).toContain('غير مثبت');
    expect(modelDown('hi', 'm', 'unreachable').text).toMatch(/could not be reached.*internet/);
    expect(modelDown('hi', 'm', 'timeout').text).not.toMatch(/loading/);
  });
});

describe('the gateway says why a call failed', () => {
  const gateway = () => {
    const config = loadConfig(isolatedEnv(tempDir('gw')));
    const meter = { run: <T>(_c: unknown, work: () => Promise<T>) => work() };
    return createGateway('chat', { ...config.modelServices.chat, adapter: 'ollama', url: 'http://127.0.0.1:9', model: 'm' }, config, meter as never, async () => undefined);
  };

  it('a refused key is auth, a closed port is unreachable, the caller running out of time is a timeout', async () => {
    vi.stubGlobal('fetch', async () => new Response('bad key', { status: 401 }));
    expect(failureOf(await gateway().json('/api/chat', {}).catch((e) => e))).toBe('auth');
    vi.stubGlobal('fetch', async () => new Response('oops', { status: 500 }));
    expect(failureOf(await gateway().json('/api/chat', {}).catch((e) => e))).toBe('other');
    vi.stubGlobal('fetch', async () => { throw Object.assign(new TypeError('fetch failed'), { cause: new Error('ECONNREFUSED') }); });
    expect(failureOf(await gateway().json('/api/chat', {}).catch((e) => e))).toBe('unreachable');
    vi.stubGlobal('fetch', (_u: string, init: RequestInit) => new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))));
    const signal = AbortSignal.timeout(30);
    expect(failureOf(await gateway().json('/api/chat', {}, signal).catch((e) => e), signal)).toBe('timeout');
  });
});
