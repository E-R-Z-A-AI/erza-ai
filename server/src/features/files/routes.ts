import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HttpError } from '../../shared/http.ts';
import type { Scope } from '../access/index.ts';
import { FileRefused, type FileStore } from './port.ts';

const STATUS: Record<FileRefused['code'], number> = { 'not-found': 404, expired: 410, 'too-large': 413, 'type-not-allowed': 415, 'mime-lie': 415, quota: 507, 'run-limit': 429 };
// Only these are sent with their own type; anything else downloads, so no stored file can render as a page.
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const answer = async <T>(work: () => Promise<T>): Promise<T> => {
  try { return await work(); } catch (e) { if (e instanceof FileRefused) throw new HttpError(e.message, STATUS[e.code], e.code); throw e; }
};

// The scope is the caller's: one owner today, so the composition root passes the personal one.
export function fileRoutes({ store, maxBytes, scope }: { store: FileStore; maxBytes: number; scope: Scope }): Hono {
  const app = new Hono();
  const limit = bodyLimit({ maxSize: maxBytes, onError: (c) => c.json({ error: `A file may be at most ${maxBytes} bytes.` }, 413) });

  app.post('/api/files', limit, async (c) => {
    const body = c.req.raw.body;
    if (!body) throw new HttpError('Send the file as the request body.');
    const ref = await answer(() => store.put(scope, c.req.query('name') ?? '', c.req.header('content-type') ?? '', body, { source: 'upload' }));
    return c.json(ref, 201);
  });

  app.get('/api/files/:fileId', async (c) => {
    const id = c.req.param('fileId');
    const stat = await answer(() => store.stat(scope, id));
    const stream = await answer(() => store.open(scope, id));
    return new Response(stream, { headers: {
      'content-type': INLINE.has(stat.mime) ? stat.mime : 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(stat.name)}`,
      'content-length': String(stat.size), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
    } });
  });

  app.delete('/api/files/:fileId', async (c) => {
    await answer(() => store.remove(scope, c.req.param('fileId')));
    return c.body(null, 204);
  });

  return app;
}
