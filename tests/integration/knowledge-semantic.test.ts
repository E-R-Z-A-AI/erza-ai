import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { KnowledgeSearch, type SearchModels } from '../../server/src/features/knowledge/search/service.ts';
import type { EmbeddingService, OcrService, Transcriber } from '../../server/src/features/models/types.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { FakeEmbeddings, FakeOcr, FakeTranscriber, pdf } from '../support/model-fakes.ts';

interface Services { embeddings?: EmbeddingService | null; ocr?: OcrService | null; transcriber?: Transcriber | null }

function setup(env: Record<string, string> = {}, services: Services = {}) {
  // The fixtures' images are a few bytes long, far under the size an icon is taken for.
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ACC_KNOWLEDGE_OCR_IMAGE_MIN_BYTES: '1', ...env }, [], tempDir('kdata'));
  const root = tempDir('kroot');
  const project = { id: 'p1', path: root };
  const current = { ...services };
  const models: SearchModels = { embeddings: () => current.embeddings ?? null, ocr: () => current.ocr ?? null, transcriber: () => current.transcriber ?? null };
  const search = new KnowledgeSearch(app.config, app.services.artifacts, models);
  const write = (rel: string, data: string | Buffer) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  const find = (q: string) => search.search(project, q, 20, []);
  const vectors = () => search.state(project.id).semantic?.vectors ?? 0;
  const settled = (n: number) => vi.waitFor(() => expect(vectors()).toBe(n), { timeout: 15_000 });
  const media = () => search.state(project.id).media;
  return { app, root, project, current, search, write, find, vectors, settled, media };
}

const paths = (r: { hits: { path: string }[] }) => r.hits.map((h) => h.path);

describe('semantic search with a fake embedding service', () => {
  const corpus = (t: ReturnType<typeof setup>) => {
    t.write('a.md', 'a red car\n');
    t.write('b.md', 'a red balloon\n');
    t.write('c.md', 'garage with a vehicle\n');
  };

  it('builds vectors in the background and fuses them with words; meaning-only hits are marked', async () => {
    const fake = new FakeEmbeddings();
    const release = fake.hold();
    const t = setup({}, { embeddings: fake });
    corpus(t);
    const first = await t.find('red automobile');
    expect(first.index.semantic).toMatchObject({ service: 'fake:a', passages: 3 });
    expect(first.hits.every((h) => !h.byMeaning)).toBe(true);
    release();
    await t.settled(3);
    expect(fake.calls.filter((c) => c.purpose === 'document').flatMap((c) => c.texts).map((x) => x.trim()).sort()).toEqual(['a.md\na red car', 'b.md\na red balloon', 'c.md\ngarage with a vehicle']);

    const fused = await t.find('red automobile');
    expect(fused.hits[0]).toMatchObject({ path: 'a.md' });
    expect(fused.hits[0]!.byMeaning).toBeUndefined();
    expect(new Set(paths(fused))).toEqual(new Set(['a.md', 'b.md', 'c.md']));
    expect(fused.hits.find((h) => h.path === 'c.md')).toMatchObject({ byMeaning: true, score: expect.any(Number) });
    expect(fused.hits.find((h) => h.path === 'b.md')!.byMeaning).toBeUndefined();
    expect(fused.total).toBe(3);
    expect(fake.calls.some((c) => c.purpose === 'query' && c.texts[0] === 'red automobile')).toBe(true);
  });

  it('embeds a repeated question once', async () => {
    const fake = new FakeEmbeddings();
    const t = setup({}, { embeddings: fake });
    corpus(t);
    await t.find('red automobile');
    await t.settled(3);
    await t.find('red automobile');
    await t.find('red automobile');
    expect(fake.calls.filter((c) => c.purpose === 'query' && c.texts[0] === 'red automobile')).toHaveLength(1);
  });

  it('reads documents and the harness knowledge by meaning, and code by its words unless code is asked for', async () => {
    const fake = new FakeEmbeddings();
    const t = setup({ ACC_KNOWLEDGE_EMBED_CODE: 'off' }, { embeddings: fake });
    t.write('notes.md', 'a red car\n');
    t.write('.agents/ROUTER.md', 'garage with a vehicle\n');
    t.write('src/car.ts', 'export const car = "red balloon";\n');
    await t.find('red');
    await t.settled(2);
    expect(fake.calls.flatMap((c) => c.texts).some((x) => x.startsWith('src/car.ts'))).toBe(false);
    expect(t.search.state(t.project.id).semantic).toMatchObject({ vectors: 2, passages: 2 });
    expect(paths(await t.find('car'))).toContain('src/car.ts');

    const all = new FakeEmbeddings();
    const c = setup({ ACC_KNOWLEDGE_EMBED_CODE: '1' }, { embeddings: all });
    c.write('notes.md', 'a red car\n');
    c.write('src/car.ts', 'export const car = "red balloon";\n');
    await c.find('red');
    await c.settled(2);
    expect(all.calls.flatMap((x) => x.texts).some((x) => x.startsWith('src/car.ts'))).toBe(true);
  });

  it('a question does not wait for the backlog: past its time limit the search answers by words, and no fault is recorded', async () => {
    const fake = new FakeEmbeddings();
    const t = setup({ ACC_KNOWLEDGE_QUESTION_EMBED_TIMEOUT_MS: '100' }, { embeddings: fake });
    corpus(t);
    await t.find('red');
    await t.settled(3);
    const release = fake.hold();
    t.write('d.md', 'a blue kite\n');
    const found = await t.find('balloon');
    expect(paths(found)).toEqual(['b.md']);
    expect(found.hits.some((h) => h.byMeaning)).toBe(false);
    expect(found.index.semantic?.error).toBeNull();
    release();
    await t.settled(4);
    expect(fake.calls.filter((c) => c.purpose === 'query')).toHaveLength(0);
    await t.find('vehicle');
    expect(fake.calls.filter((c) => c.purpose === 'query')).toHaveLength(1);
  });

  it('says the project is still being read by meaning when a search finds little, and stops once it is read', async () => {
    const fake = new FakeEmbeddings();
    const release = fake.hold();
    const t = setup({}, { embeddings: fake });
    corpus(t);
    const early = await t.find('سيارة');
    expect(early.hits).toEqual([]);
    expect(early.meaningPending).toEqual({ done: 0, total: 3 });
    expect((await t.find('red')).meaningPending).toEqual({ done: 0, total: 3 });
    const held = new FakeEmbeddings();
    const releaseHeld = held.hold();
    const enough = setup({ ACC_KNOWLEDGE_FEW_HITS: '2' }, { embeddings: held });
    corpus(enough);
    expect((await enough.find('red')).meaningPending).toBeNull();
    releaseHeld();
    release();
    await t.settled(3);
    expect((await t.find('سيارة')).meaningPending).toBeNull();

    const plain = setup();
    corpus(plain);
    expect((await plain.find('سيارة')).meaningPending).toBeNull();
  });

  it('with no service, or a service that has failed, results equal the lexical-only ones', async () => {
    const plain = setup();
    corpus(plain);
    const lexical = await plain.find('red automobile');
    expect(lexical.index.semantic).toBeNull();

    const down = new FakeEmbeddings();
    down.failWhen = () => true;
    const t = setup({}, { embeddings: down });
    corpus(t);
    await t.find('red');
    await vi.waitFor(() => expect(t.search.state('p1').semantic?.error).toMatch(/embedding service down/));
    const withFailure = await t.find('red automobile');
    expect(withFailure.hits).toEqual(lexical.hits.map((h) => ({ ...h, modifiedAt: expect.any(String), origin: expect.anything() })));
    expect(withFailure.total).toBe(lexical.total);
    expect(down.calls.every((c) => c.purpose === 'document')).toBe(true);
  });

  it('cuts meaning hits below the minimum score', async () => {
    const strict = setup({ ACC_KNOWLEDGE_SEMANTIC_MIN_SCORE: '0.9' }, { embeddings: new FakeEmbeddings() });
    strict.write('near.md', 'a car and an apple\n');
    strict.write('exact.md', 'a vehicle\n');
    await strict.find('x');
    await strict.settled(2);
    expect(paths(await strict.find('automobile'))).toEqual(['exact.md']);

    const loose = setup({ ACC_KNOWLEDGE_SEMANTIC_MIN_SCORE: '0.3' }, { embeddings: new FakeEmbeddings() });
    loose.write('near.md', 'a car and an apple\n');
    loose.write('exact.md', 'a vehicle\n');
    await loose.find('x');
    await loose.settled(2);
    expect(new Set(paths(await loose.find('automobile')))).toEqual(new Set(['near.md', 'exact.md']));
  });

  it('rebuilds the vectors when the service id changes, and ignores the old ones meanwhile', async () => {
    const a = new FakeEmbeddings('fake:a');
    const t = setup({}, { embeddings: a });
    corpus(t);
    await t.find('red');
    await t.settled(3);
    const b = new FakeEmbeddings('fake:b');
    t.current.embeddings = b;
    expect(t.vectors()).toBe(0);
    await t.find('red');
    await t.settled(3);
    expect(t.search.state('p1').semantic).toMatchObject({ service: 'fake:b', vectors: 3 });
    expect(b.calls.filter((c) => c.purpose === 'document').flatMap((c) => c.texts)).toHaveLength(3);
  });

  it('resumes after a failed batch: only the missing passages are sent again, and only on a re-read', async () => {
    const fake = new FakeEmbeddings();
    fake.failWhen = (n) => n === 2;
    const release = fake.hold();
    const t = setup({ ACC_KNOWLEDGE_EMBED_BATCH: '1' }, { embeddings: fake });
    corpus(t);
    await t.find('red');
    release();
    await vi.waitFor(() => expect(t.search.state('p1').semantic?.error).toBe('embedding service down'));
    expect(t.vectors()).toBe(1);
    const documents = () => fake.calls.filter((c) => c.purpose === 'document');
    const afterFailure = documents().length;

    await t.find('red');
    await t.search.idle(t.project.id);
    expect(documents().length).toBe(afterFailure);

    await t.search.reindex(t.project);
    await t.settled(3);
    expect(t.search.state('p1').semantic?.error).toBeNull();
    const resumed = documents().slice(afterFailure).flatMap((c) => c.texts);
    expect(resumed).toHaveLength(2);
    expect(new Set(resumed).size).toBe(2);
  });
});

describe('media queue with fake OCR and transcription', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const waitOcr = (t: ReturnType<typeof setup>, n: number) => vi.waitFor(() => expect(t.media().ocr).toBe(n), { timeout: 15_000 });

  it('reads an image once, finds its text, and never re-sends an unchanged file', async () => {
    const ocr = new FakeOcr(['image/png'], 'Invoice from Quokka Traders');
    const t = setup({}, { ocr });
    t.write('scans/receipt.png', png);
    await t.find('quokka');
    await waitOcr(t, 1);
    const found = await t.find('quokka');
    expect(found.hits[0]).toMatchObject({ path: 'scans/receipt.png', location: 'image' });
    expect(ocr.calls).toEqual([{ path: path.join(t.root, 'scans/receipt.png'), mime: 'image/png' }]);

    await t.search.reindex(t.project);
    await t.find('quokka');
    await t.search.idle(t.project.id);
    expect(ocr.calls).toHaveLength(1);

    t.write('scans/receipt.png', Buffer.concat([png, Buffer.from([9, 9])]));
    await t.search.reindex(t.project);
    await vi.waitFor(() => expect(ocr.calls).toHaveLength(2));
  });

  it('leaves an icon, and a software project\'s image, out of the background reading', async () => {
    const ocr = new FakeOcr(['image/png']);
    const t = setup({ ACC_KNOWLEDGE_OCR_IMAGE_MIN_BYTES: '100' }, { ocr });
    t.write('icon.png', png);
    t.write('scan.png', Buffer.alloc(200, 1));
    await t.find('x');
    await waitOcr(t, 1);
    expect(ocr.calls.map((c) => path.basename(c.path))).toEqual(['scan.png']);
    expect(t.media().skipped).toEqual([{ path: 'icon.png', reason: 'Too small to hold text worth reading' }]);

    const unused = new FakeOcr(['image/png']);
    const s = setup({}, { ocr: unused });
    s.write('shot.png', png);
    await s.search.search({ ...s.project, kind: 'software' }, 'x', 20, []);
    await vi.waitFor(() => expect(s.media().skipped).toEqual([{ path: 'shot.png', reason: 'An image in a software project: read on request, not in the background' }]));
    expect(unused.calls).toHaveLength(0);
  });

  it('gives each skip reason', async () => {
    const ocr = new FakeOcr(['image/png']);
    const t = setup({ ACC_KNOWLEDGE_OCR_MAX_BYTES: '1000000', ACC_KNOWLEDGE_MEDIA_PER_PASS: '1' }, { ocr });
    t.write('wrong.tif', png);
    t.write('talk.mp3', 'audio');
    t.write('big.png', Buffer.alloc(1_600_000, 1));
    t.write('one.png', png);
    t.write('two.png', Buffer.concat([png, png]));
    await t.find('x');
    await vi.waitFor(() => expect(ocr.calls.length).toBe(1));
    await vi.waitFor(() => expect(t.media().skippedTotal).toBe(4));
    const reasons = Object.fromEntries(t.media().skipped.map((s) => [s.path, s.reason]));
    expect(reasons['wrong.tif']).toBe('The OCR service does not read .tif files');
    expect(reasons['talk.mp3']).toBe('No transcription service configured');
    expect(reasons['big.png']).toBe('Larger than the 1 MB limit for OCR');
    expect(Object.entries(reasons).filter(([, r]) => r === 'Waiting to be read by the OCR service')).toHaveLength(1);

    const failing = new FakeOcr(['image/png']);
    failing.fail = 'boom';
    const f = setup({}, { ocr: failing });
    f.write('x.png', png);
    await f.find('x');
    await vi.waitFor(() => expect(f.media().skipped).toEqual([{ path: 'x.png', reason: 'Service failed: boom' }]));
    await f.find('x');
    await t.search.idle(t.project.id);
    expect(failing.calls).toHaveLength(1);
    failing.fail = null;
    await f.search.reindex(f.project);
    await waitOcr(f, 1);
    expect(failing.calls).toHaveLength(2);
  });

  it('transcribes with mm:ss and speaker locators', async () => {
    const asr = new FakeTranscriber([
      { startMs: 65_000, endMs: 70_000, speaker: 'speaker 1', text: 'quarterly numbers look strong' },
      { startMs: 3_725_000, endMs: 3_730_000, speaker: null, text: 'then the zebra budget' },
    ]);
    const t = setup({}, { transcriber: asr });
    t.write('calls/standup.mp3', 'audio bytes');
    await t.find('x');
    await vi.waitFor(() => expect(t.media().transcribed).toBe(1));
    expect((await t.find('quarterly')).hits[0]).toMatchObject({ path: 'calls/standup.mp3', location: '01:05 · speaker 1' });
    expect((await t.find('zebra')).hits[0]).toMatchObject({ location: '1:02:05' });
  });

  it('never sends a sensitive file to a service', async () => {
    const ocr = new FakeOcr(['image/png']);
    const asr = new FakeTranscriber([{ startMs: 0, endMs: 1, speaker: null, text: 'hi' }]);
    const t = setup({}, { ocr, transcriber: asr });
    for (const rel of ['secrets.png', '.env.png', 'keys/id_rsa.png', 'vault.key', 'secrets/voice.mp3']) t.write(rel, png);
    t.write('ok.png', png);
    await t.find('x');
    await waitOcr(t, 1);
    await t.search.idle(t.project.id);
    expect(ocr.calls.map((c) => path.basename(c.path))).toEqual(['ok.png']);
    expect(asr.calls).toEqual([]);
  });
});

describe('PDF', () => {
  it('reads a digital PDF into "page N" units and never sends it to OCR', async () => {
    const ocr = new FakeOcr(['application/pdf']);
    const t = setup({}, { ocr });
    t.write('docs/report.pdf', pdf(['Introduction to the annual report', 'Findings: the zanzibar project exceeded its goals']));
    const result = await t.find('zanzibar');
    expect(result.hits[0]).toMatchObject({ path: 'docs/report.pdf', type: 'pdf', location: 'page 2' });
    await t.search.idle(t.project.id);
    expect(ocr.calls).toEqual([]);
    expect(t.media().skippedTotal).toBe(0);
  });

  it('a corrupt PDF gets a read-error reason', async () => {
    const t = setup();
    t.write('bad.pdf', '%PDF-1.4\nthis is not a pdf at all');
    const state = (await t.find('x')).index;
    expect(state.skipped).toEqual([{ path: 'bad.pdf', reason: expect.stringMatching(/^Could not read this PDF/) }]);
  });

  it('a PDF with no text layer is "scanned" without OCR, and waits for OCR that accepts pdf', async () => {
    const scanned = pdf([null, null]);
    const none = setup();
    none.write('scan.pdf', scanned);
    expect((await none.find('x')).index.skipped).toEqual([{ path: 'scan.pdf', reason: 'Scanned PDF: set up OCR in Models' }]);

    const imagesOnly = new FakeOcr(['image/png']);
    const noPdf = setup({}, { ocr: imagesOnly });
    noPdf.write('scan.pdf', scanned);
    await noPdf.find('x');
    await vi.waitFor(() => expect(noPdf.media().skipped).toEqual([{ path: 'scan.pdf', reason: 'The OCR service does not read .pdf files' }]));
    expect(imagesOnly.calls).toEqual([]);

    const ocr = new FakeOcr(['application/pdf'], 'first page words\fsecond page narwhal');
    const t = setup({}, { ocr });
    t.write('scan.pdf', scanned);
    await t.find('narwhal');
    await vi.waitFor(() => expect(t.media().ocr).toBe(1));
    expect((await t.find('narwhal')).hits[0]).toMatchObject({ path: 'scan.pdf', location: 'page 2' });
    expect(ocr.calls).toEqual([{ path: path.join(t.root, 'scan.pdf'), mime: 'application/pdf' }]);
  });
});
