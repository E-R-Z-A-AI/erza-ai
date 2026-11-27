import { Hono, type Context } from 'hono';
import type { DraftManifestResponse, HeldVersion, ManifestView } from '../../../../../contracts/permissions.ts';
import { readBody } from '../../../shared/http.ts';
import type { WorkflowStore } from '../store.ts';

export function manifestRoutes({ store, who }: { store: WorkflowStore; who: (c: Context) => string }): Hono {
  const app = new Hono();
  app.get('/api/workflows/:wid/manifest', async (c) => c.json(await store.manifestOfDraft(c.req.param('wid')) satisfies DraftManifestResponse));
  app.get('/api/workflows/:wid/versions/:vid/manifest', async (c) => c.json(await store.manifestOfVersion(c.req.param('wid'), c.req.param('vid')) satisfies ManifestView));
  app.get('/api/workflows/:wid/held-version', async (c) => c.json({ held: (await store.heldVersions(c.req.param('wid')))[0] ?? null } satisfies { held: HeldVersion | null }));
  app.post('/api/workflows/:wid/versions/:vid/approve', async (c) => {
    const body = await readBody(c);
    return c.json({ workflow: await store.approveVersion(c.req.param('wid'), c.req.param('vid'), body.manifestHash, who(c), body.threeWayOff === true) });
  });
  return app;
}
