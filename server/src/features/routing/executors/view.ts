import { TASK_KINDS, type RoutingExecutorView, type WorkRequest } from '../../../../../contracts/api.ts';
import { planTier } from '../decide/plan.ts';
import { readWork } from '../decide/read.ts';
import type { RouterDeps } from '../decide/types.ts';
import { candidatesOf } from './candidates.ts';
import { skipOf, type Ctx } from './eligible.ts';

// Every agent with its tier and, per kind of work, whether it could take a medium piece of attended work now.
export async function executorViews(deps: RouterDeps, projectId: string): Promise<RoutingExecutorView[]> {
  const policy = deps.policy.effective(projectId);
  const choices = await deps.choices();
  return candidatesOf(choices, deps.catalog(), policy).map((c) => {
    const eligible: RoutingExecutorView['eligible'] = {};
    for (const kind of TASK_KINDS) {
      const req: WorkRequest = { source: 'chat', projectId, attended: true, text: '', trusted: true, kind };
      const read = { ...readWork(req, policy, deps), size: 'M' as const };
      const plan = planTier(req, read, policy);
      const x: Ctx = { req, read, policy, floor: plan.floor, deps, legacy: null, reference: null };
      eligible[kind] = c.executor.model === null ? 'it runs whichever model its runtime defaults to' : skipOf(c, x)?.reason ?? null;
    }
    const price = c.entry?.price;
    return { profileId: c.executor.profileId, label: c.label, runtime: c.executor.runtime, model: c.executor.model, tier: c.executor.tier, state: c.stateKind, priceInPerM: price?.inPerM ?? null, priceOutPerM: price?.outPerM ?? null, local: c.local, eligible };
  });
}
