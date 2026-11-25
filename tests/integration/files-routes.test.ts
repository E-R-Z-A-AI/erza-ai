import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { afterEach, describe, expect, it } from 'vitest';
import { authorise, OwnerAuthoriser, PERSONAL_SCOPE, type Identity } from '../../server/src/features/access/index.ts';
import { DiskFileStore, fileRoutes, filesAccess } from '../../server/src/features/files/index.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const MAX = 2_000;
const dbs: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(dbs.splice(0).map((d) => d.close())); });

function api(identity: Identity = { resolve: () => ({ id: 'owner', kind: 'person', instance: 'local' }) }) {
  const databases = new DatabaseProviders({ dataDir: tempDir('files-routes-db'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  dbs.push(databases);
  const store = new DiskFileStore({ databases, dir: tempDir('files-routes'), limits: { maxBytes: MAX, maxTotalBytes: 100_000, maxPerRun: 5, retentionHours: 1, sweepMinutes: 10, types: ['html', 'png', 'txt'] } });
  const app = new Hono();
  app.onError((e, c) => c.json({ error: e.message }, (e instanceof HttpError ? e.status : 500) as ContentfulStatusCode));
  app.use('*', authorise(filesAccess, identity, new OwnerAuthoriser(), () => {}));
  app.route('/', fileRoutes({ store, maxBytes: MAX, scope: PERSONAL_SCOPE }));
  return app;
}

describe('file routes', () => {
  it('an HTML file downloads as an attachment, never inline, and can be removed', async () => {
    const app = api();
    const put = await app.request('/api/files?name=page.html', { method: 'POST', headers: { 'content-type': 'text/html' }, body: '<script>alert(1)</script>' });
    expect(put.status).toBe(201);
    const ref = (await put.json()) as { fileId: string; mime: string };
    expect(ref.mime).toBe('text/html');
    const got = await app.request(`/api/files/${ref.fileId}`);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('application/octet-stream');
    expect(got.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(got.headers.get('x-content-type-options')).toBe('nosniff');
    expect(got.headers.get('cache-control')).toBe('no-store');
    expect(await got.text()).toBe('<script>alert(1)</script>');
    expect((await app.request(`/api/files/${ref.fileId}`, { method: 'DELETE' })).status).toBe(204);
    expect((await app.request(`/api/files/${ref.fileId}`)).status).toBe(404);
  });

  it('a body over the cap is 413 and a lying type is 415', async () => {
    const app = api();
    expect((await app.request('/api/files?name=a.txt', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x'.repeat(MAX + 1) })).status).toBe(413);
    expect((await app.request('/api/files?name=a.png', { method: 'POST', headers: { 'content-type': 'image/png' }, body: 'not a png' })).status).toBe(415);
  });

  it('every route is in the access table, and a request without an actor is refused', async () => {
    for (const key of Object.keys(filesAccess)) expect(routeAccess[key]).toEqual(filesAccess[key]);
    const app = api({ resolve: () => null });
    expect((await app.request('/api/files?name=a.txt', { method: 'POST', body: 'hi' })).status).toBe(401);
    expect((await app.request('/api/files/00000000-0000-4000-8000-000000000000')).status).toBe(401);
  });
});
