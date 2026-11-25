import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ServiceCalls } from '../../server/src/features/connections/calls.ts';
import { ActionSchema } from '../../server/src/features/connections/definition.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const ME = { kind: 'personal' as const, id: 'me' };
const PDF = Buffer.from('%PDF-1.4\n% a statement\n');
const got: { headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
let origin = '';
const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    got.push({ headers: req.headers, body: Buffer.concat(chunks) });
    if (req.url === '/statement') { res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="statement.pdf"' }); res.end(PDF); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}');
  });
});
beforeAll(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const action = (a: Record<string, unknown>) => ActionSchema.parse({ title: 'A', summary: 'A.', input: { type: 'object', properties: {} }, ...a });
function calls(withFiles = true) {
  const store = memoryFileStore();
  const def = {
    id: 'docs', name: 'Docs', baseUrl: origin, auth: { kind: 'bearer' }, actions: [
      action({ id: 'fetch-statement', method: 'GET', path: '/statement', files: { download: true } }),
      action({ id: 'upload-raw', method: 'POST', path: '/upload', input: { type: 'object', properties: { doc: { type: 'file' } }, required: ['doc'] }, files: { upload: { param: 'doc', as: 'raw' } } }),
      action({ id: 'upload-form', method: 'POST', path: '/upload', input: { type: 'object', properties: { doc: { type: 'file' } }, required: ['doc'] }, files: { upload: { param: 'doc', as: 'multipart', field: 'attachment' } } }),
    ],
  };
  const rec = { id: 'c1', name: 'Docs', service: 'docs', auth: 'bearer', scopes: [], settings: {}, reconnect: null };
  const svc = new ServiceCalls({ config: loadConfig({}), catalog: { get: () => def } as never, store: { get: () => rec, credentials: async () => ({ token: 'tok' }) } as never, oauth: {} as never, ...(withFiles ? { files: () => store } : {}) });
  const run = (id: string, input: Record<string, unknown> = {}, scope = ME) => svc.execute('c1', 'docs', id, input, undefined, { scope, runId: 'r', nodeId: 'n' });
  return { store, run, svc };
}

describe('service actions that move files (AC-23)', () => {
  it('a download action stores the answer as a file and returns its reference', async () => {
    const { run, store } = calls();
    const out = await run('fetch-statement');
    expect(out.output).toMatchObject({ name: 'statement.pdf', mime: 'application/pdf', size: PDF.length });
    expect(store.files.get((out.output as { fileId: string }).fileId)?.origin).toEqual({ source: 'download', runId: 'r', nodeId: 'n' });
  });

  it('a file input is opened in the run scope and sent raw or as multipart; another scope reads as missing', async () => {
    const { run, store } = calls();
    const doc = store.add(ME, 'report.md', '# report');
    await run('upload-raw', { doc });
    expect(got.at(-1)!.body.toString()).toBe('# report');
    expect(got.at(-1)!.headers['content-type']).toBe('text/markdown');
    expect(got.at(-1)!.headers.authorization).toBe('Bearer tok');
    await run('upload-form', { doc });
    expect(got.at(-1)!.headers['content-type']).toMatch(/^multipart\/form-data/);
    expect(got.at(-1)!.body.toString()).toMatch(/name="attachment"; filename="report.md"[\s\S]*# report/);
    const theirs = store.add({ kind: 'client', id: 'acme' }, 'x.md', '# x');
    await expect(run('upload-raw', { doc: theirs })).rejects.toThrow('no such file');
    await expect(run('upload-raw', { doc: 'not a file' })).rejects.toThrow('a file from an earlier step');
  });

  it('without the file store a file action fails plainly', async () => {
    await expect(calls(false).run('fetch-statement')).rejects.toThrow('Files are not available here.');
  });
});
