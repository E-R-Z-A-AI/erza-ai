import { describe, expect, it } from 'vitest';
import type { ModelCategory, SetupAnswers, SetupCurrent, SetupMachine } from '../../contracts/api.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { familyOf, fits, loadFamilies } from '../../server/src/features/models/families.ts';
import { protocolsFor } from '../../server/src/features/models/settings.ts';
import { recommend, type SetupHost, type SetupModel } from '../../server/src/features/models/setup/recommend.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const config = loadConfig(isolatedEnv(tempDir('setup')));
const families = loadFamilies(config);
const GB = 1e9;

const machine = (ramGb: number, vramGb: number | null = null): SetupMachine => ({ ramGb, cpus: 8, gpu: vramGb ? { name: 'GPU', vramGb } : null, unifiedMemory: false, platform: 'win32' });
const model = (id: string, gb: number, chat = true): SetupModel => ({ id, bytes: gb * GB, chat });
const ollama = (models: SetupModel[], running = true): SetupHost => ({ id: 'ollama', label: 'Ollama', protocol: 'ollama', baseUrl: 'http://127.0.0.1:11434', local: true, host: '127.0.0.1:11434', running, models });
const whisper: SetupHost = { id: 'whisper', label: 'whisper.cpp', protocol: 'whisper-cpp', baseUrl: 'http://127.0.0.1:8080', local: true, host: '127.0.0.1:8080', running: true, models: [] };
const anthropic: SetupHost = { id: 'claude', label: 'Anthropic', protocol: 'anthropic-compatible', baseUrl: 'https://api.anthropic.com', local: false, host: 'api.anthropic.com', running: true, models: ['claude-opus-5', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5', 'claude-sonnet-5'].map((id) => ({ id, bytes: null, chat: true })) };
const nothing: Record<ModelCategory, SetupCurrent | null> = { embeddings: null, transcription: null, ocr: null, chat: null, decisions: null };

function run(m: SetupMachine, hosts: SetupHost[], answers: Partial<SetupAnswers> = {}, current = nothing) {
  const items = recommend({ machine: m, answers: { where: 'local', arabic: true, ...answers }, hosts, current, families, ramShare: config.setupRamShare, serves: (c, p) => protocolsFor(c).includes(p) });
  return Object.fromEntries(items.map((i) => [i.category, i])) as Record<ModelCategory, (typeof items)[number]>;
}

describe('the model families table', () => {
  it('classifies by name, most specific first, and an unknown model fits everywhere', () => {
    expect(familyOf(families, 'qwen3-embedding:0.6b')?.id).toBe('qwen3-embedding');
    expect(familyOf(families, 'embeddinggemma:latest')?.id).toBe('embeddinggemma');
    expect(familyOf(families, 'qwen3-vl:8b')?.id).toBe('qwen3-vl');
    expect(familyOf(families, 'hf.co/someone/Qwen3.5-9B-GGUF:Q4')?.id).toBe('qwen3.5');
    expect(familyOf(families, 'totally-new-model')).toBeNull();
    expect(fits(familyOf(families, 'bge-m3'), 'chat')).toBe(false);
    expect(fits(familyOf(families, 'bge-m3'), 'ocr')).toBe(false);
    expect(fits(familyOf(families, 'qwen2.5:7b'), 'embeddings')).toBe(false);
    expect(fits(familyOf(families, 'qwen2.5:7b'), 'ocr')).toBe(true);
    expect(fits(null, 'embeddings')).toBe(true);
  });
});

describe('Quick setup recommendations', () => {
  it('8 GB, no graphics card: only models that fit, and a small one to download for what is missing', () => {
    const r = run(machine(8), [ollama([model('qwen3-embedding:0.6b', 0.6), model('qwen2.5:7b', 4.7), model('qwen3-vl:8b', 6.1)])]);
    expect(r.embeddings.choice).toMatchObject({ model: 'qwen3-embedding:0.6b', dimensions: 1024, local: true });
    expect(r.chat.choice).toBeNull();
    expect(r.chat.download).toMatchObject({ name: 'qwen3.5:4b', providerId: 'ollama' });
    expect(r.ocr.choice).toBeNull();
    expect(r.ocr.download).toMatchObject({ name: 'qwen3-vl:4b' });
  });

  it('32 GB with a graphics card: the strongest installed model for each job, by what it is good at', () => {
    const r = run(machine(32, 8), [ollama([model('qwen3-embedding:0.6b', 0.6), model('bge-m3', 1.2, false), model('qwen2.5:7b', 4.7), model('qwen3.5:9b', 6.6), model('qwen3-vl:8b', 6.1)]), whisper]);
    expect(r.embeddings.choice?.model).toBe('qwen3-embedding:0.6b');
    expect(r.chat.choice?.model).toBe('qwen3.5:9b');
    expect(r.ocr.choice?.model).toBe('qwen3-vl:8b');
    expect(r.transcription.choice?.provider.id).toBe('whisper');
    expect(r.decisions.choice).toBeNull();
    expect(r.decisions.note).toMatch(/Optional/);
  });

  it('never offers an embedding model for chat or a chat model for search', () => {
    const r = run(machine(32), [ollama([model('bge-m3', 1.2, false), model('qwen2.5:7b', 4.7)])]);
    expect(r.chat.choice?.model).toBe('qwen2.5:7b');
    expect(r.embeddings.choice?.model).toBe('bge-m3');
    const only = run(machine(32), [ollama([model('qwen2.5:7b', 4.7)])]);
    expect(only.embeddings.choice).toBeNull();
  });

  it('online allowed: chat and scans go to a keyed provider, the cheapest family and the newest model, search stays local', () => {
    const r = run(machine(16), [ollama([model('qwen3-embedding:0.6b', 0.6), model('qwen2.5:7b', 4.7)]), anthropic], { where: 'cloud' });
    expect(r.chat.choice).toMatchObject({ provider: { id: 'claude' }, model: 'claude-haiku-5-5', local: false, host: 'api.anthropic.com' });
    expect(r.ocr.choice?.provider.id).toBe('claude');
    expect(r.embeddings.choice?.provider.id).toBe('ollama');
  });

  it('on this computer only: nothing is ever chosen from an online provider', () => {
    const r = run(machine(16), [anthropic]);
    for (const category of ['embeddings', 'transcription', 'ocr', 'chat'] as const) expect(r[category].choice).toBeNull();
  });

  it('cloud only, no local server: Anthropic cannot serve search or recordings, and the note says why nothing was chosen', () => {
    const r = run(machine(8), [ollama([], false), anthropic], { where: 'cloud' });
    expect(r.embeddings.choice).toBeNull();
    expect(r.embeddings.note).toMatch(/Ollama is not running/);
    expect(r.transcription.choice).toBeNull();
    expect(r.chat.choice?.provider.id).toBe('claude');
  });

  it('Arabic need rules out English-only models; English only allows them', () => {
    const hosts = [ollama([model('nomic-embed-text', 0.3), model('llama3.2:3b', 2), model('mxbai-embed-large', 0.7)])];
    const arabic = run(machine(16), hosts, { arabic: true });
    expect(arabic.embeddings.choice).toBeNull();
    expect(arabic.chat.choice).toBeNull();
    expect(arabic.embeddings.download).toMatchObject({ name: 'qwen3-embedding:0.6b' });
    const english = run(machine(16), hosts, { arabic: false });
    expect(english.embeddings.choice?.model).toBe('mxbai-embed-large');
    expect(english.chat.choice?.model).toBe('llama3.2:3b');
  });

  it('keeps a setup that works, and replaces one whose model its provider does not serve', () => {
    const hosts = [ollama([model('qwen3-embedding:0.6b', 0.6), model('qwen2.5:7b', 4.7), model('qwen3.5:9b', 6.6)])];
    const working = { ...nothing, chat: { providerId: 'ollama', label: 'Ollama', model: 'qwen2.5:7b', ready: true } };
    expect(run(machine(32), hosts, {}, working).chat).toMatchObject({ keep: true, choice: { model: 'qwen2.5:7b' } });
    const wrong = { ...nothing, ocr: { providerId: 'claude', label: 'Anthropic', model: 'qwen3-vl:8b', ready: true } };
    const r = run(machine(32), [...hosts, anthropic], { where: 'cloud' }, wrong);
    expect(r.ocr.keep).toBe(false);
    expect(r.ocr.choice?.model).toMatch(/^claude-haiku/);
  });

  it('typed decisions only when a System One provider exists', () => {
    const laya: SetupHost = { id: 'laya', label: 'Laya', protocol: 'systemone', baseUrl: 'http://127.0.0.1:8077', local: true, host: '127.0.0.1:8077', running: true, models: [] };
    expect(run(machine(16), [laya]).decisions.choice?.provider.id).toBe('laya');
  });

  it('a server on this computer that ERZA has not added is offered with no provider id', () => {
    const fresh: SetupHost = { ...ollama([model('qwen3-embedding:0.6b', 0.6)]), id: null };
    expect(run(machine(8), [fresh]).embeddings.choice?.provider).toMatchObject({ id: null, protocol: 'ollama' });
  });
});
