import { Hono, type Context } from 'hono';
import type { BrowserProfilesResponse, BrowserSignInsResponse, BrowserSitesResponse } from '../../../../contracts/browser.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere, CREDENTIAL_KEY, type Credential } from '../../shared/security.ts';
import type { BrowserProfiles } from './profiles.ts';
import type { BrowserSignIns } from './signins.ts';
import type { BrowserSites } from './site-rules.ts';

export interface SavedRouteDeps { config: Config; profiles: BrowserProfiles; signIns: BrowserSignIns; sites: BrowserSites; projectExists: (id: string) => boolean }

// What the person keeps for the agent browser: profiles, sign-ins and site rules. Read from the paired page;
// changed only by the person at this computer, never by an agent's token, the token file or another device.
export function savedRoutes(d: SavedRouteDeps): Hono {
  const { config: c } = d;
  const app = new Hono();
  const project = (ctx: Context) => {
    const id = ctx.req.param('id') ?? '';
    if (!d.projectExists(id)) throw new HttpError('There is no such project.', 404);
    return id;
  };
  const reader = (ctx: Context) => {
    if ((ctx.get(CREDENTIAL_KEY) as Credential | undefined)?.kind !== 'browser') throw new HttpError('Browser profiles, sign-ins and site rules are seen only from the ERZA page.', 403);
    return project(ctx);
  };
  const person = (ctx: Context) => {
    if (!byPersonHere(ctx, c)) throw new HttpError('Browser profiles, sign-ins and site rules are changed only by the person at this computer, from the ERZA page.', 403);
    return project(ctx);
  };

  app.get('/api/projects/:id/browser/profiles', async (ctx) => ctx.json({ profiles: await d.profiles.list(reader(ctx)), max: c.browserProfilesMax } satisfies BrowserProfilesResponse));
  app.post('/api/projects/:id/browser/profiles', async (ctx) => { const id = person(ctx); return ctx.json(await d.profiles.create(id, (await readBody(ctx)).name), 201); });
  app.delete('/api/projects/:id/browser/profiles/:profileId', async (ctx) => { await d.profiles.remove(ctx.req.param('profileId'), person(ctx)); return ctx.body(null, 204); });

  app.get('/api/projects/:id/browser/sign-ins', async (ctx) => ctx.json({ signIns: await d.signIns.list(reader(ctx)), max: c.browserSignInsMax, enabled: c.browserVaultSignIn, vault: await d.signIns.vaultReady() } satisfies BrowserSignInsResponse));
  app.post('/api/projects/:id/browser/sign-ins', async (ctx) => { const id = person(ctx); return ctx.json(await d.signIns.create(id, await readBody(ctx)), 201); });
  app.delete('/api/projects/:id/browser/sign-ins/:signInId', async (ctx) => { await d.signIns.remove(ctx.req.param('signInId'), person(ctx)); return ctx.body(null, 204); });

  app.get('/api/projects/:id/browser/sites', async (ctx) => ctx.json({ sites: await d.sites.list(reader(ctx)), max: c.browserSitesMax } satisfies BrowserSitesResponse));
  app.put('/api/projects/:id/browser/sites/:domain', async (ctx) => { const id = person(ctx); return ctx.json(await d.sites.set(id, ctx.req.param('domain'), (await readBody(ctx)).decision)); });
  app.delete('/api/projects/:id/browser/sites/:domain', async (ctx) => { await d.sites.remove(person(ctx), ctx.req.param('domain')); return ctx.body(null, 204); });

  return app;
}
