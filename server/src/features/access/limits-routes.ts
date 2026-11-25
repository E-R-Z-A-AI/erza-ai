import { Hono } from 'hono';
import { LIMIT_KEYS, type LimitKey, type ProjectLimits } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { localOwner } from './local.ts';
import { explainPolicy } from './levels.ts';
import { POLICY_KEYS, type PolicyPatch } from './policy.ts';
import type { PolicyStore } from './policy-store.ts';
import type { Scope } from './types.ts';

export interface LimitsDeps {
  policies: PolicyStore;
  scope: Scope;
  known: (projectId: string) => void;
  defaultBudgetUsd: () => number | null;
  audit: Audit;
}

const isLimitKey = (k: string): k is LimitKey => (LIMIT_KEYS as readonly string[]).includes(k);

export const limitsAccess = {
  'GET /api/projects/:id/limits': { action: 'policies.read' },
  'PUT /api/projects/:id/limits': { action: 'policies.change' },
  'DELETE /api/projects/:id/limits/:key': { action: 'policies.change' },
} as const;

export function limitsRoutes({ policies, scope, known, defaultBudgetUsd, audit }: LimitsDeps): Hono {
  const app = new Hono();
  const target = (projectId: string) => ({ scope, projectId });

  app.get('/api/projects/:id/limits', async (c) => {
    const id = c.req.param('id');
    known(id);
    const { policy, from } = explainPolicy(await policies.layers(target(id)));
    const limits = Object.fromEntries(POLICY_KEYS.map((k) => [k, { value: policy[k], from: from[k].at(-1) ?? 'default', ...(policy.locked.includes(k) ? { lockedBy: from[k][0] ?? 'company' } : {}) }]));
    return c.json({ limits, own: await policies.get('project', id) ?? {}, defaultBudgetUsd: defaultBudgetUsd() } satisfies ProjectLimits);
  });

  app.put('/api/projects/:id/limits', async (c) => {
    const id = c.req.param('id');
    known(id);
    const { confirmLoosen, ...patch } = await readBody(c);
    if ('locked' in patch) throw new HttpError('A project cannot lock a limit; locking belongs to the levels above.', 422);
    const bad = Object.keys(patch).filter((k) => !isLimitKey(k));
    if (bad.length || !Object.keys(patch).length) throw new HttpError(`A project sets ${LIMIT_KEYS.join(', ')}; not ${bad.join(', ') || 'nothing'}.`, 422);
    if (patch.monthlyUsdCap !== undefined && (typeof patch.monthlyUsdCap !== 'number' || !(patch.monthlyUsdCap > 0))) throw new HttpError('The monthly budget is a number of dollars above 0; use Reset to follow your default.', 422);
    const fallback = defaultBudgetUsd();
    const raises = typeof patch.monthlyUsdCap === 'number' && fallback !== null && patch.monthlyUsdCap > fallback;
    if (raises && confirmLoosen !== true) throw new HttpError(`That is more than your default of $${fallback}. Confirm to let this project spend more.`, 409);
    const own = await policies.get('project', id) ?? {};
    const saved = await policies.put('project', id, { ...own, ...patch } as PolicyPatch, localOwner()).catch((e: unknown) => { throw new HttpError((e as Error).message, 422); });
    audit({ actor: 'person', area: 'access', action: 'project limits changed', projectId: id, detail: Object.keys(patch).join(', '), outcome: 'saved' });
    if (raises) audit({ actor: 'person', area: 'approvals', action: 'budget raised', projectId: id, detail: `$${patch.monthlyUsdCap} a month, above the default of $${fallback}`, outcome: 'confirmed' });
    return c.json({ own: saved });
  });

  app.delete('/api/projects/:id/limits/:key', async (c) => {
    const id = c.req.param('id');
    const key = c.req.param('key');
    known(id);
    if (!isLimitKey(key)) throw new HttpError(`No project limit named ${key}.`, 404);
    const { [key]: _gone, ...rest } = await policies.get('project', id) ?? {};
    if (Object.keys(rest).length) await policies.put('project', id, rest, localOwner()); else await policies.remove('project', id);
    audit({ actor: 'person', area: 'access', action: 'project limits changed', projectId: id, detail: `${key} reset`, outcome: 'reset' });
    return c.json({ own: rest });
  });

  return app;
}
