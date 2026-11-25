import type { Context, MiddlewareHandler } from 'hono';
import type { Audit } from '../../shared/audit.ts';
import type { AccessTable, Actor, Authoriser, Identity, RouteAccess } from './types.ts';

export const ACTOR_KEY = 'actor';

export const routeKey = (method: string, path: string): string => `${method} ${path}`;

// A route's own handler is the first matched one that is not middleware; undeclared means denied.
export function declarationFor(table: AccessTable, matched: readonly { method: string; path: string }[]): { key: string; access: RouteAccess | 'public' | undefined } | null {
  const handler = matched.find((r) => r.method !== 'ALL');
  if (!handler) return null;
  const key = routeKey(handler.method, handler.path);
  return { key, access: table[key] };
}

const auditActor = (actor: Actor | null) => (actor?.kind === 'agent' ? 'agent' : actor?.kind === 'person' ? 'person' : 'app');

export function authorise(table: AccessTable, identity: Identity, authoriser: Authoriser, audit: Audit): MiddlewareHandler {
  const deny = (c: Context, actor: Actor | null, what: string, reason: string, status: 401 | 403) => {
    audit({ actor: auditActor(actor), area: 'access', action: `denied ${what}`, detail: `${actor ? `${actor.kind} ${actor.id}` : 'no actor'}: ${reason}`, outcome: 'denied' });
    return c.json({ error: reason }, status);
  };
  return async (c, next) => {
    const found = declarationFor(table, c.req.matchedRoutes);
    if (!found || found.access === 'public') return next();
    if (!found.access) return deny(c, identity.resolve(c), found.key, 'This route declares no action, so it is refused.', 403);
    const actor = identity.resolve(c);
    if (!actor) return deny(c, null, found.key, 'Not signed in.', 401);
    c.set(ACTOR_KEY, actor);
    const decision = authoriser.can(actor, found.access.action);
    if (!decision.allow) return deny(c, actor, found.access.action, decision.reason, 403);
    return next();
  };
}
