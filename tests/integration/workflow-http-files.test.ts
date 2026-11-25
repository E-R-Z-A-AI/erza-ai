import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lint } from '../../server/src/features/export/lint.ts';
import { httpStep } from '../../server/src/features/workflows/engine/http-step.ts';
import type { HttpStepRequest } from '../../server/src/features/workflows/engine/port.ts';
import { exportBlockerOf } from '../../server/src/features/workflows/index.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { straight, anything, cel } from '../../server/src/features/workflows/nodes/sample.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const ME = { kind: 'personal' as const, id: 'me' };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BIG = Buffer.concat([PNG, Buffer.alloc(5_000_000, 7)]);
const received: { headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
let base = '';
const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    received.push({ headers: req.headers, body: Buffer.concat(chunks) });
    if (req.url === '/big.png') { res.writeHead(200, { 'content-type': 'image/png', 'content-length': BIG.length, 'content-disposition': 'attachment; filename="photo.png"' }); res.end(BIG); return; }
    if (req.url === '/chunked') { res.writeHead(200, { 'content-type': 'image/png' }); res.write(PNG); res.write(Buffer.alloc(3_000)); res.end(Buffer.alloc(3_000)); return; }
    if (req.url === '/moved') { res.writeHead(302, { location: `${base}/big.png` }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok');
  });
});
beforeAll(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const store = memoryFileStore();
const step = httpStep({ secret: async () => null, policy: async () => ({ egressHosts: { allow: null, deny: [] } }) as never, timeoutMs: 10_000, maxTimeoutMs: 10_000, responseChars: 1_000, fetchFn: fetch, files: store, maxFileBytes: 6_000_000 });
const call = (path: string, more: Partial<HttpStepRequest> = {}) => step({ runId: 'r', nodeId: 'n', attempt: 1, scope: ME, runAs: 'owner', projectId: null, signal: new AbortController().signal, emit: () => {}, method: 'GET', url: { literal: `${base}${path}` }, headers: {}, ...more });

describe('HTTP steps that move files (AC-20 to AC-22)', () => {
  it('save keeps a 5 MB binary answer as a file, named from the answer', async () => {
    const out = await call('/big.png', { save: {} });
    expect(out.body).toMatchObject({ name: 'photo.png', mime: 'image/png', size: BIG.length });
    expect(store.files.get((out.body as { fileId: string }).fileId)?.origin).toEqual({ source: 'download', runId: 'r', nodeId: 'n' });
  });

  it('an over-cap content-length fails before reading, a chunked one at the cap, and a redirect is not followed', async () => {
    await expect(call('/big.png', { save: { maxBytes: 1_000 } })).rejects.toThrow('larger than 1000 bytes');
    await expect(call('/chunked', { save: { maxBytes: 4_000 } })).rejects.toThrow('larger than 4000 bytes');
    const moved = await call('/moved', { save: {} });
    expect(moved.status).toBe(302);
  });

  it('upload sends a stored file raw and as multipart', async () => {
    const file = store.add(ME, 'notes.txt', 'hello file');
    await call('/up', { method: 'POST', upload: { file, as: 'raw' } });
    expect(received.at(-1)).toMatchObject({ body: Buffer.from('hello file') });
    expect(received.at(-1)!.headers['content-type']).toBe('text/plain');
    await call('/up', { method: 'POST', upload: { file, as: 'multipart', field: 'doc' } });
    const multipart = received.at(-1)!;
    expect(multipart.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(multipart.body.toString()).toMatch(/name="doc"; filename="notes.txt"[\s\S]*hello file/);
    const theirs = memoryFileStore().add({ kind: 'client', id: 'acme' }, 'x.txt', 'no');
    await expect(call('/up', { method: 'POST', upload: { file: theirs, as: 'raw' } })).rejects.toThrow('no such file');
  });

  it('without the file binding, save and upload fail; their configs block export, a plain request does not', async () => {
    const bare = httpStep({ secret: async () => null, policy: async () => ({ egressHosts: { allow: null, deny: [] } }) as never, timeoutMs: 1_000, maxTimeoutMs: 1_000, responseChars: 100, fetchFn: fetch });
    await expect(bare({ runId: 'r', nodeId: 'n', attempt: 1, scope: ME, runAs: 'o', projectId: null, signal: new AbortController().signal, emit: () => {}, method: 'GET', url: { literal: `${base}/x` }, headers: {}, save: {} })).rejects.toThrow('Files are not available here.');
    expect(exportBlockerOf({ type: 'http.request', config: { method: 'GET', url: 'https://e.com', output: 'o', save: {} } })).toContain('moves files');
    expect(exportBlockerOf({ type: 'http.request', config: { method: 'GET', url: 'https://e.com', output: 'o' } })).toBeNull();
    expect(ALL_MODULES.find((m) => m.spec.type === 'http.request')!.traits.exportable).toBe(true);
  });

  it('an upload takes no other body and no GET', () => {
    const lang = celLanguage(2_000);
    const def = (config: Record<string, unknown>) => straight({ id: 'h', type: 'http.request', config: { url: 'https://e.com', output: 'o', ...config } }, { o: anything });
    expect(validateWorkflow(def({ method: 'GET', upload: { file: cel('inputs.f'), as: 'raw' } }), lang).definition).toBeNull();
    expect(validateWorkflow(def({ method: 'POST', body: 'x', upload: { file: cel('inputs.f'), as: 'raw' } }), lang).definition).toBeNull();
    expect(validateWorkflow(def({ method: 'POST', upload: { file: cel('inputs.f'), as: 'multipart', field: 'doc' } }), lang).issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('lint names a file reference anywhere in a definition, not a string that only looks like an id', () => {
    const ref = { fileId: '0b8e7a52-8d2c-4a40-9f62-4a3f3c1d2e10', name: 'a.pdf', mime: 'application/pdf', size: 3 };
    const findings = lint({ state: { f: { default: ref } }, closure: [{ x: ref }], dataset: [{ input: { file: ref } }], plain: ref.fileId }, 'bundle', { forbidden: [] });
    expect(findings.map((f) => f.where)).toEqual(['bundle.state.f.default', 'bundle.closure[0].x', 'bundle.dataset[0].input.file']);
    expect(findings[0].problem).toContain('files never travel in an export');
  });
});
