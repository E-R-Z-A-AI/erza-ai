import { Hono, type Context } from 'hono';
import { describe, expect, it } from 'vitest';
import { authorise, LocalIdentity, OwnerAuthoriser } from '../../server/src/features/access/index.ts';
import { backgroundRoutes, type BackgroundService } from '../../server/src/features/background/index.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { CREDENTIAL_KEY } from '../../server/src/shared/security.ts';

const figure = { month: '2026-11', capUsd: 5, projects: [{ projectId: 'a', spentUsd: 0.04 }] };

const as = (credential: unknown) => {
  const app = new Hono();
  app.use('*', async (c, next) => { (c as Context).set(CREDENTIAL_KEY, credential); await next(); });
  app.use('*', authorise(routeAccess, new LocalIdentity(), new OwnerAuthoriser(), () => {}));
  app.route('/', backgroundRoutes({ projectSpend: async () => figure } as unknown as BackgroundService));
  return app;
};

describe('GET /api/background/spend', () => {
  it('serves the figure to the owner and refuses an agent session like the other background routes', async () => {
    expect(await (await as({ kind: 'owner' }).request('/api/background/spend')).json()).toEqual(figure);
    expect((await as({ kind: 'session', sessionId: 's' }).request('/api/background/spend')).status).toBe(403);
    expect((await as({ kind: 'session', sessionId: 's' }).request('/api/background')).status).toBe(403);
  });
});
