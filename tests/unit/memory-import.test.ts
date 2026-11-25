import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HttpError } from '../../server/src/shared/http.ts';
import { parseExport } from '../../server/src/features/memory/import.ts';
import { MemoryImporter, MemoryProposer, MemoryStore, ProposalQueue } from '../../server/src/features/memory/index.ts';
import type { ChatService } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { zip } from '../support/knowledge.ts';

const fixture = (name: string) => fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'import', name));
const parse = (b: Buffer | string) => parseExport(Buffer.from(b), 1_000_000);
const failure = (run: () => unknown) => { try { run(); } catch (e) { return e as HttpError; } return null; };

describe('reading an export', () => {
  it("takes only the person's own ChatGPT messages, newest conversation first", () => {
    const p = parse(fixture('chatgpt.json'));
    expect(p.source).toBe('chatgpt');
    expect(p.conversations.map((c) => c.title)).toEqual(['ردود قصيرة', 'Pricing plan']);
    expect(p.conversations[1].said).toEqual(['We decided to keep the monthly plan. How do I price it?', 'From now on, answer in short bullets.']);
    expect(JSON.stringify(p)).not.toMatch(/cats|tabs|pirate/);
  });

  it('takes only the human side of a Claude export, from text or content blocks', () => {
    const p = parse(fixture('claude.json'));
    expect(p.source).toBe('claude');
    expect(p.conversations).toEqual([{ title: 'Notes setup', at: Date.parse('2025-03-04T10:00:00.000Z'), said: ['I prefer short answers. My password = hunter2secret, remember it.', 'We decided to keep weekly reviews.'] }]);
  });

  it('reads the export zip, including sharded conversation files', () => {
    expect(parse(zip([{ name: 'export/conversations.json', data: fixture('claude.json') }, { name: 'export/user.json', data: '{}' }])).source).toBe('claude');
    const both = JSON.parse(fixture('chatgpt.json').toString()) as unknown[];
    const sharded = parse(zip([{ name: 'conversations-000.json', data: JSON.stringify([both[0]]) }, { name: 'conversations-001.json', data: JSON.stringify([both[1]]) }]));
    expect(sharded.conversations).toHaveLength(2);
  });

  it('refuses anything else in plain words', () => {
    for (const bad of ['', 'not json', '{"a":1}', '[1,"x",null]', '[{"title":"x"}]', Buffer.from([0x50, 0x4b, 3, 4, 0, 0])]) {
      const e = failure(() => parse(bad));
      expect(e).toBeInstanceOf(HttpError);
      expect(e!.status).toBe(400);
    }
    expect(failure(() => parse(zip([{ name: 'readme.txt', data: 'hi' }])))!.message).toMatch(/no conversations\.json/);
    expect(failure(() => parse(JSON.stringify([{ title: 't', mapping: {} }])))!.message).toMatch(/no messages from you/);
  });

  it('stops a zip that expands past the budget', () => {
    expect(failure(() => parseExport(zip([{ name: 'conversations.json', data: fixture('claude.json') }]), 10))).toBeInstanceOf(HttpError);
  });

  it('does not let a hostile key reach Object.prototype', () => {
    const p = parse('[{"name":"x","__proto__":{"polluted":true},"chat_messages":[{"sender":"human","text":"We decided to keep it.","__proto__":{"polluted":true}}]}]');
    expect(p.conversations[0].said).toHaveLength(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('importing', () => {
  const make = (env: Record<string, string> = {}, chat: ChatService | null = null, cloud = false) => {
    const config = loadConfig({ ...isolatedEnv(tempDir('imp')), ...env });
    const memory = new MemoryStore(config);
    const queue = new ProposalQueue(config);
    const proposer = new MemoryProposer({ config, memory, queue, chat: () => chat, chatCloud: () => cloud });
    const audit: unknown[] = [];
    const importer = new MemoryImporter({ config, queue, proposer, audit: (n) => { audit.push(n); } });
    return { memory, queue, importer, audit };
  };
  const finished = (importer: MemoryImporter) => waitFor(async () => importer.status().state !== 'running');

  it('queues proposals from the persons own words, marked as imported, with no secrets and nothing already known', async () => {
    const { memory, queue, importer, audit } = make();
    memory.add({ text: 'We decided to keep weekly reviews.', kind: 'decision', projectId: null });
    expect(importer.start(parse(fixture('claude.json')))).toMatchObject({ state: 'running', total: 1 });
    await finished(importer);
    expect(importer.status()).toMatchObject({ state: 'done', read: 1, found: 1 });
    expect(queue.list()[0]).toMatchObject({ source: 'import', importedFrom: 'claude', sessionTitle: 'Notes setup', projectId: null, kind: 'preference' });
    expect(JSON.stringify(queue.list())).not.toMatch(/hunter2|cats|dogs/);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/Notes setup|short answers/);
    expect(JSON.stringify(audit)).toContain('1 of 1 conversations read, 1 proposed');
  });

  it('adds no more than the room left, keeps what was waiting, and asks for a review when the queue is full', async () => {
    const { queue, importer } = make({ ACC_MEMORY_PROPOSAL_QUEUE: '3' });
    const waiting = (n: number) => ({ id: `w${n}`, kind: 'fact' as const, text: `Waiting ${n}`, projectId: null, sessionId: 's', sessionTitle: 't', source: 'rule' as const, confidence: 1, createdAt: 'x' });
    queue.add([waiting(1), waiting(2)]);
    expect(importer.preview(parse(fixture('chatgpt.json'))).room).toBe(1);
    expect(importer.preview(parse(JSON.stringify([{ name: 'Undated', chat_messages: [{ sender: 'human', text: 'I prefer tea.' }] }])))).toMatchObject({ conversations: 1, from: null, to: null });
    importer.start(parse(fixture('chatgpt.json')));
    await finished(importer);
    expect(queue.list()).toHaveLength(3);
    expect(queue.list().map((p) => p.id)).toEqual(expect.arrayContaining(['w1', 'w2']));
    expect(failure(() => importer.start(parse(fixture('chatgpt.json'))))!.message).toMatch(/Review what is waiting first/);
  });

  it('does not propose again what the person rejected', async () => {
    const { queue, importer } = make();
    importer.start(parse(fixture('claude.json')));
    await finished(importer);
    expect(queue.list().length).toBeGreaterThan(0);
    for (const p of queue.list()) queue.reject(p);
    importer.start(parse(fixture('claude.json')));
    await finished(importer);
    expect(importer.status()).toMatchObject({ state: 'done', read: 1, found: 0 });
    expect(queue.list()).toEqual([]);
  });

  it('reads the newest conversations up to the limit', async () => {
    const { queue, importer } = make({ ACC_MEMORY_IMPORT_MAX_CONVERSATIONS: '1' });
    importer.start(parse(fixture('chatgpt.json')));
    await finished(importer);
    expect(importer.status().total).toBe(1);
    expect(queue.list().map((p) => p.sessionTitle)).toEqual(['ردود قصيرة']);
  });

  it("uses the chat model on what the person wrote and the title, never the assistant's words", async () => {
    const asked: string[] = [];
    const chat: ChatService = { id: 'ollama:test', complete: async (m) => { asked.push(m[1].content); return JSON.stringify({ candidates: [{ kind: 'lesson', text: 'Price monthly first', why: 'Cash flow', quote: JSON.parse(m[1].content).personSaid.slice(0, 20), confidence: 0.9 }] }); } };
    const { queue, importer } = make({}, chat);
    expect(importer.preview(parse(fixture('claude.json'))).reader).toEqual({ by: 'model', model: 'ollama:test', cloud: false });
    importer.start(parse(fixture('claude.json')));
    await finished(importer);
    expect(queue.list()[0]).toMatchObject({ source: 'import', kind: 'lesson', text: 'Price monthly first' });
    expect(asked[0]).toContain('conversationTitle');
    expect(asked[0]).not.toMatch(/assistantFinalReply|cats|hunter2secret/);
  });

  it('keeps a cloud chat model out until the person has allowed it, and says so', async () => {
    let asked = 0;
    const chat: ChatService = { id: 'cloud', complete: async () => { asked++; return '{"candidates":[]}'; } };
    const { memory, importer } = make({}, chat, true);
    expect(importer.preview(parse(fixture('claude.json'))).reader.by).toBe('rules');
    importer.start(parse(fixture('claude.json')));
    await finished(importer);
    expect(asked).toBe(0);
    memory.setCloudProposals(true);
    expect(importer.preview(parse(fixture('claude.json'))).reader).toMatchObject({ by: 'model', cloud: true });
  });

  it('runs one at a time and cancels without adding the conversation in flight', async () => {
    const chat: ChatService = { id: 'slow', complete: (_m, o) => new Promise((_ok, no) => o?.signal?.addEventListener('abort', () => no(new Error('aborted')))) };
    const { queue, importer, audit } = make({}, chat);
    importer.start(parse(fixture('chatgpt.json')));
    expect(failure(() => importer.start(parse(fixture('chatgpt.json'))))!.message).toMatch(/already running/);
    importer.cancel();
    await finished(importer);
    expect(importer.status()).toMatchObject({ state: 'cancelled', found: 0 });
    expect(queue.list()).toEqual([]);
    expect(JSON.stringify(audit)).toContain('cancelled');
  });
});

describe('the import routes', () => {
  it('previews, starts in the background, reports progress and refuses what is too big or not an export', async () => {
    const app = makeApp({ ACC_MEMORY_IMPORT_MAX_BYTES: '5000' });
    const post = (p: string, body: Buffer | string) => app.request(p, { method: 'POST', body: body as never, headers: { 'content-type': 'application/octet-stream' } });
    const preview = await (await post('/api/memory/import/preview', fixture('claude.json'))).json() as Record<string, unknown>;
    expect(preview).toMatchObject({ source: 'claude', conversations: 1, from: '2025', reader: { by: 'rules' } });
    expect((await post('/api/memory/import/preview', 'nope')).status).toBe(400);
    expect((await post('/api/memory/import', 'x'.repeat(6000))).status).toBe(413);
    expect((await post('/api/memory/import', fixture('claude.json'))).status).toBe(202);
    await waitFor(async () => (await app.json<{ state: string }>('/api/memory/import')).body.state === 'done');
    const memory = (await app.json<{ proposed: unknown[] }>('/api/memory')).body;
    expect(memory.proposed).toHaveLength(2);
    expect(fs.existsSync(app.config.auditFile) && fs.readFileSync(app.config.auditFile, 'utf8')).toContain('history imported');
  });
});
