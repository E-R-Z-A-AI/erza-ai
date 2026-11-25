import { Hono } from 'hono';
import type { PackDiscovery, PackFetchResponse, PacksResponse, PackUpdateCheck, SkillSummary } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { findOverlaps } from './overlaps.ts';
import type { PackService } from './packs.ts';
import { pluginContents } from './plugins.ts';
import { YourPacks } from './yours.ts';

export interface PackDeps { config: Config; skills: () => SkillSummary[]; packs: PackService; audit: Audit }

export function packRoutes({ config, skills, packs, audit }: PackDeps): Hono {
  const app = new Hono();
  const yours = new YourPacks(config, packs, audit);

  app.get('/api/packs', (c) => c.json({ packs: packs.list() } satisfies PacksResponse));
  app.post('/api/packs/:id/fetch', async (c) => c.json(await packs.fetch(c.req.param('id')) satisfies PackFetchResponse));
  app.get('/api/packs/:id/review', (c) => c.json(packs.review(c.req.param('id')) satisfies PackFetchResponse));
  app.post('/api/packs/:id/register', async (c) => {
    const seen = (await readBody(c)).seen;
    if (!seen || typeof seen !== 'object' || Array.isArray(seen) || !Object.values(seen).every((v) => typeof v === 'string')) throw new HttpError('seen must map each reviewed skill to the fingerprint that was shown.');
    return c.json({ pack: await packs.register(c.req.param('id'), seen as Record<string, string>) });
  });
  app.delete('/api/packs/:id', (c) => c.json({ pack: packs.remove(c.req.param('id')) }));

  app.post('/api/packs/yours/discover', async (c) => { const b = await readBody(c); return c.json(await yours.discover(b.url, b.ref) satisfies PackDiscovery); });
  app.post('/api/packs/yours', async (c) => c.json({ pack: yours.create(await readBody(c)) }, 201));
  app.patch('/api/packs/yours/:id', async (c) => c.json({ pack: yours.edit(c.req.param('id'), await readBody(c)) }));
  app.delete('/api/packs/yours/:id', (c) => c.json({ pack: yours.delete(c.req.param('id')) }));
  app.post('/api/packs/yours/:id/check', async (c) => c.json(await yours.check(c.req.param('id')) satisfies PackUpdateCheck));
  app.post('/api/packs/yours/:id/repin', async (c) => c.json({ pack: yours.repin(c.req.param('id'), (await readBody(c)).commit) }));

  app.get('/api/catalog/plugins', (c) => c.json(pluginContents(config)));
  app.get('/api/catalog/overlaps', (c) => c.json(findOverlaps(skills(), config)));
  return app;
}
