import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readIndex } from '../../server/src/features/knowledge/readers.ts';
import { KnowledgeSearch } from '../../server/src/features/knowledge/search/service.ts';
import type { ChatMessage, ChatService } from '../../server/src/features/models/types.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { ScriptedChat } from '../support/model-fakes.ts';

const restating = (words: string) => JSON.stringify({ intent: words, keywords: words.split(' ') });

class HangingChat implements ChatService {
  readonly id = 'hang';
  async complete(_m: ChatMessage[], o: { signal?: AbortSignal } = {}): Promise<string> {
    return new Promise((_, reject) => o.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
  }
}

function setup(env: Record<string, string> = {}, chat: ChatService | null = null) {
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ...env }, [], tempDir('kdata'));
  const root = tempDir('kroot');
  const project = { id: 'p1', path: root };
  const search = new KnowledgeSearch(app.config, app.services.artifacts, { embeddings: () => null, ocr: () => null, transcriber: () => null, chat: () => chat });
  const write = (rel: string, data: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  const find = (q: string) => search.search(project, q, 20, []);
  return { root, write, find };
}
const paths = (r: { hits: { path: string }[] }) => r.hits.map((h) => h.path);

describe('a question not in Latin script is also searched by its English restatement', () => {
  const corpus = (t: ReturnType<typeof setup>) => t.write('billing.md', 'The invoice payment schedule is monthly.\n');

  it('finds the English file, marks the restatement, and caches it per question', async () => {
    const chat = new ScriptedChat(restating('invoice payment schedule'));
    const t = setup({}, chat);
    corpus(t);
    const first = await t.find('جدول الدفع');
    expect(paths(first)).toEqual(['billing.md']);
    expect(first.steer?.restated).toContain('invoice payment schedule');
    await t.find('جدول الدفع');
    expect(chat.calls).toHaveLength(1);
  });

  it('is not asked for a Latin question, and without a chat model searches as written', async () => {
    const chat = new ScriptedChat(restating('x'));
    const t = setup({}, chat);
    corpus(t);
    expect(paths(await t.find('invoice schedule'))).toEqual(['billing.md']);
    expect(chat.calls).toHaveLength(0);
    const none = setup();
    corpus(none);
    const r = await none.find('جدول الدفع');
    expect(r.hits).toEqual([]);
    expect(r.steer).toBeUndefined();
  });

  it('is not asked when the question already named its file', async () => {
    const chat = new ScriptedChat(restating('x'));
    const t = setup({}, chat);
    corpus(t);
    expect(paths(await t.find('billing.md'))).toEqual(['billing.md']);
    expect(chat.calls).toHaveLength(0);
  });

  it('falls back to the question as written on a failure or a timeout', async () => {
    const failing = setup({}, new ScriptedChat(new Error('model down')));
    corpus(failing);
    expect((await failing.find('جدول الدفع')).hits).toEqual([]);
    const slow = setup({ ACC_KNOWLEDGE_RESTATE_TIMEOUT_MS: '50' }, new HangingChat());
    corpus(slow);
    expect((await slow.find('جدول الدفع')).hits).toEqual([]);
  });

  it('can be switched off', async () => {
    const chat = new ScriptedChat(restating('invoice'));
    const t = setup({ ACC_KNOWLEDGE_RESTATE: '0' }, chat);
    corpus(t);
    expect((await t.find('جدول الدفع')).hits).toEqual([]);
    expect(chat.calls).toHaveLength(0);
  });
});

describe('kit scopes in the generated index', () => {
  it('reads paths and context as a string or an array, and entryFiles when present', () => {
    const t = setup();
    t.write('.agents/index.generated.json', JSON.stringify({ scopes: [
      { id: 'a', paths: 'src/a', context: 'docs/a.md', entryFiles: 'src/a/main.ts' },
      { id: 'b', paths: ['src/b', 'src/b2'], context: ['docs/b.md', 'docs/b2.md'], entryFiles: ['src/b/index.ts'] },
      { id: 'c' },
    ] }));
    const [a, b, c] = readIndex(t.root, 100_000).scopes;
    expect(a).toMatchObject({ paths: ['src/a'], context: 'docs/a.md', contextFiles: ['docs/a.md'], entryFiles: ['src/a/main.ts'] });
    expect(b).toMatchObject({ paths: ['src/b', 'src/b2'], context: 'docs/b.md', contextFiles: ['docs/b.md', 'docs/b2.md'], entryFiles: ['src/b/index.ts'] });
    expect(c).toMatchObject({ paths: [], context: null, contextFiles: [], entryFiles: [] });
  });
});

describe('the scope the question points at steers ranking', () => {
  const index = JSON.stringify({ scopes: [
    { id: 'invoices', paths: ['src/billing'], context: 'docs/billing.md', entryFiles: ['src/billing/main.ts'] },
    { id: 'search', paths: ['src/search'] },
  ] });
  const corpus = (t: ReturnType<typeof setup>, withIndex = true) => {
    t.write('src/other/handler.ts', 'invoice handler invoice handler invoice handler\n');
    t.write('src/billing/handler.ts', 'export const handler = invoice;\n');
    t.write('src/billing/main.ts', 'startup wiring only\n');
    t.write('src/search/other.ts', 'nothing relevant\n');
    if (withIndex) t.write('.agents/index.generated.json', index);
  };

  it('puts hits under the scope first and adds its entry files', async () => {
    const plain = setup({ ACC_KNOWLEDGE_SCOPE_BOOST: '1' });
    corpus(plain);
    const before = await plain.find('invoice handler');
    expect(paths(before)[0]).toBe('src/other/handler.ts');
    expect(paths(before)).not.toContain('src/billing/main.ts');
    expect(before.steer).toBeUndefined();

    const t = setup({ ACC_KNOWLEDGE_SCOPE_BOOST: '3' });
    corpus(t);
    const after = await t.find('invoice handler');
    expect(paths(after)[0]).toBe('src/billing/handler.ts');
    expect(paths(after)).toContain('src/billing/main.ts');
    expect(after.steer).toEqual({ scopes: ['invoices'] });
  });

  it('changes nothing without an index or when no scope matches the question', async () => {
    const none = setup();
    corpus(none, false);
    const r = await none.find('invoice handler');
    expect(r.steer).toBeUndefined();
    expect(paths(r)[0]).toBe('src/other/handler.ts');
    const t = setup();
    corpus(t);
    expect((await t.find('startup wiring')).steer).toBeUndefined();
  });
});
