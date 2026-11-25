import { Hono, type Context } from 'hono';
import type { CapabilitiesResponse } from '../../../../contracts/api.ts';
import { PERSONAL_SCOPE } from './local.ts';
import { ACTOR_KEY } from './route-access.ts';
import type { Actor, Authoriser } from './types.ts';

export interface CapabilityDeps { authoriser: Authoriser; actions: () => string[] }

export function capabilityRoutes({ authoriser, actions }: CapabilityDeps): Hono {
  const app = new Hono();
  app.get('/api/me/capabilities', (c) => {
    const actor = (c as Context).get(ACTOR_KEY) as Actor;
    const resources: Record<string, string[]> = {};
    for (const action of actions()) {
      const [type, verb] = action.split('.');
      if (authoriser.can(actor, action).allow) (resources[type] ??= []).push(verb);
    }
    return c.json({ actor: { id: actor.id, kind: actor.kind }, scopes: [{ scope: PERSONAL_SCOPE, resources }] } satisfies CapabilitiesResponse);
  });
  return app;
}
