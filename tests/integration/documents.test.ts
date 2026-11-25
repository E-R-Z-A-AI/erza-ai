import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentsAnswerResponse, DocumentsSearchResponse, DocumentsState } from '../../contracts/api.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
let server: http.Server;
let url = '';
let embedDown = false;

// Stands in for Ollama's /api/embed: a word-hash vector, so passages sharing words are near each other.
const vector = (text: string) => {
  const v = new Array(64).fill(0);
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 64, 7)] += 1;
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const { input } = JSON.parse(body) as { input: string[] };
      res.setHeader('content-type', 'application/json');
      if (embedDown) { res.statusCode = 500; res.end(JSON.stringify({ error: 'model not loaded' })); return; }
      res.end(JSON.stringify({ embeddings: input.map(vector) }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); for (const d of dirs) removeTree(d); });

describe('retrieval over documents', () => {
  it('indexes a non-code project\'s notes into LanceDB and finds passages by words and meaning, with their section', async () => {
    const root = tempDir('docs-general');
    dirs.push(root);
    fs.writeFileSync(path.join(root, 'refunds.md'), '# Refund policy\n\n## Time limit\nA customer may return an item within fourteen days of delivery.\n\n## Cash on delivery\nCash orders are refunded by bank transfer.\n');
    fs.writeFileSync(path.join(root, 'سياسة.md'), '# سياسة الشحن\n\n## مدة التوصيل\nيصل الطلب داخل عمّان خلال يومين عمل.\n');
    fs.writeFileSync(path.join(root, 'notes.txt'), 'The office opens at nine in the morning.\n');
    const app = makeApp({ ACC_DOCUMENTS_EMBED_URL: url, ACC_DOCUMENTS_RERANK: '0' });
    const id = (await app.json<{ project: { id: string; kind: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;

    expect((await app.json(`/api/projects/${id}/documents/reindex`, { method: 'POST' })).status).toBe(202);
    const state = await waitFor(async () => { const s = (await app.json<DocumentsState>(`/api/projects/${id}/documents`)).body; return !s.running && (s.indexedAt || s.problem) ? s : null; });
    expect(state).toMatchObject({ files: 3, skipped: [], problem: null });
    expect(state.chunks).toBeGreaterThanOrEqual(4);

    const en = await app.json<DocumentsSearchResponse>('/api/documents/search', { method: 'POST', body: { projectId: id, query: 'how many days to return an item' } });
    expect(en.body.how).toEqual({ words: true, meaning: true, reranked: false });
    expect(en.body.hits[0]).toMatchObject({ path: 'refunds.md', title: 'Refund policy', section: 'Time limit', page: null });
    const ar = await app.json<DocumentsSearchResponse>('/api/documents/search', { method: 'POST', body: { projectId: id, query: 'التوصيل داخل عمّان' } });
    expect(ar.body.hits[0]).toMatchObject({ path: 'سياسة.md', section: 'مدة التوصيل' });

    const asked = await app.json<DocumentsAnswerResponse>('/api/documents/ask', { method: 'POST', body: { projectId: id, question: 'When does the office open?' } });
    expect(asked.body.answer).toBe('');
    expect(asked.body.problems.join(' ')).toMatch(/No chat model/);
    expect(asked.body.hits.some((h) => h.path === 'notes.txt')).toBe(true);
    expect((await app.json('/api/documents/search', { method: 'POST', body: { projectId: id, query: '  ' } })).status).toBe(400);

    fs.rmSync(path.join(root, 'notes.txt'));
    fs.appendFileSync(path.join(root, 'refunds.md'), '\n## Damaged items\nDamaged items are replaced free of charge.\n');
    await app.json(`/api/projects/${id}/documents/reindex`, { method: 'POST' });
    const again = await waitFor(async () => { const s = (await app.json<DocumentsState>(`/api/projects/${id}/documents`)).body; return !s.running && s.files === 2 ? s : null; });
    expect(again.files).toBe(2);
    const damaged = await app.json<DocumentsSearchResponse>('/api/documents/search', { method: 'POST', body: { projectId: id, query: 'damaged items replaced' } });
    expect(damaged.body.hits[0]).toMatchObject({ path: 'refunds.md', section: 'Damaged items' });
    expect(damaged.body.hits.some((h) => h.path === 'notes.txt')).toBe(false);
  });

  it('keeps the last good passages when a re-read fails, tries the file again, and keeps same-named files of two projects apart', async () => {
    const one = tempDir('docs-one');
    const two = tempDir('docs-two');
    dirs.push(one, two);
    fs.writeFileSync(path.join(one, 'notes.md'), '# Notes\n\nThe office opens at nine.\n');
    fs.writeFileSync(path.join(two, 'notes.md'), '# Notes\n\nThe warehouse opens at seven.\n');
    const app = makeApp({ ACC_DOCUMENTS_EMBED_URL: url, ACC_DOCUMENTS_RERANK: '0' });
    const add = async (root: string) => (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
    const read = async (id: string, done: (s: DocumentsState) => boolean) => {
      await app.json(`/api/projects/${id}/documents/reindex`, { method: 'POST' });
      return waitFor(async () => { const s = (await app.json<DocumentsState>(`/api/projects/${id}/documents`)).body; return !s.running && s.indexedAt && done(s) ? s : null; });
    };
    const a = await add(one);
    const b = await add(two);
    await read(a, (s) => s.files === 1);
    await read(b, (s) => s.files === 1);
    const both = await app.json<DocumentsSearchResponse>('/api/documents/search', { method: 'POST', body: { query: 'opens' } });
    expect(both.body.hits.map((h) => h.projectId).sort()).toEqual([a, b].sort());

    fs.writeFileSync(path.join(one, 'notes.md'), '# Notes\n\nThe office opens at ten.\n');
    embedDown = true;
    try { expect((await read(a, (s) => s.skipped.length === 1)).skipped[0].reason).toMatch(/model not loaded/); } finally { embedDown = false; }
    const kept = await app.json<DocumentsSearchResponse>('/api/documents/search', { method: 'POST', body: { projectId: a, query: 'office opens' } });
    expect(kept.body.hits[0].text).toContain('nine');
    expect((await read(a, (s) => s.skipped.length === 0)).files).toBe(1);
    const fresh = await app.json<DocumentsSearchResponse>('/api/documents/search', { method: 'POST', body: { projectId: a, query: 'office opens' } });
    expect(fresh.body.hits.map((h) => h.text).join(' ')).toContain('ten');
    expect(fresh.body.hits.map((h) => h.text).join(' ')).not.toContain('nine');
  });

  it('reads only PDF and Office files as documents in a software project, and says when Docling is missing', async () => {
    const root = tempDir('docs-software');
    dirs.push(root);
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, 'README.md'), '# Code notes\n');
    fs.writeFileSync(path.join(root, 'spec.pdf'), '%PDF-1.4 not really');
    const app = makeApp({ ACC_DOCUMENTS_EMBED_URL: url, ACC_DOCUMENTS_RERANK: '0', ACC_DOCUMENTS_DOCLING: path.join(root, 'no-docling.exe') });
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
    await app.json(`/api/projects/${id}/documents/reindex`, { method: 'POST' });
    const state = await waitFor(async () => { const s = (await app.json<DocumentsState>(`/api/projects/${id}/documents`)).body; return !s.running && s.indexedAt ? s : null; });
    expect(state.files).toBe(0);
    expect(state.skipped).toEqual([{ path: 'spec.pdf', reason: expect.stringMatching(/Docling was not found/) }]);
    expect(state.problem).toMatch(/Docling was not found/);
  });
});
