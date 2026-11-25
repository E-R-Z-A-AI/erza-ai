import { approvalRequiredFor, bareToolName, type Policy, type PolicyTarget } from '../../access/index.ts';
import { egressRefusal } from './http-step.ts';
import type { GateRequest, PolicyTier, RuntimeBindings } from './port.ts';
import type { RunStore } from './run-store.ts';

export interface GateDeps {
  policies: { effective(target: PolicyTarget): Promise<Policy> };
  runs: Pick<RunStore, 'monthSpend'>;
  modelOf: (profileId: string) => string | null;
  guard?: { step(req: GateRequest): Promise<string | null> };
  notifyUrl?: string;
  // Why a runtime step may not start: its run has spent its budget.
  budget?: (req: GateRequest) => Promise<string | null>;
}

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

// before_step of the policy middleware. Anything it cannot establish refuses the step: it fails closed.
export function policyGate({ policies, runs, modelOf, guard, notifyUrl, budget }: GateDeps): RuntimeBindings['gate'] {
  return async (req) => {
    const outside = await guard?.step(req);
    if (outside) return outside;
    if (req.kind === 'runtime' && budget) {
      try { const spent = await budget(req); if (spent) return spent; } catch (e) { return `The run budget could not be read (${e instanceof Error ? e.message : String(e)}), so the step was not started.`; }
    }
    let policy: Policy;
    try { policy = await policies.effective({ scope: req.scope, ...(req.projectId ? { projectId: req.projectId } : {}), ...(req.personaId ? { personaId: req.personaId } : {}) }); } catch (e) {
      return `The policy for this step could not be resolved (${e instanceof Error ? e.message : String(e)}), so it was not started.`;
    }
    if (policy.monthlyUsdCap !== null) {
      const spent = await runs.monthSpend(req.scope, monthStart(new Date()));
      if (spent >= policy.monthlyUsdCap) return `This month's workflow spending ($${spent.toFixed(2)}) has reached the cap of $${policy.monthlyUsdCap.toFixed(2)}.`;
    }
    if (req.kind !== 'model' && req.kind !== 'http' && req.kind !== 'browser' && req.kind !== 'service' && req.kind !== 'notify' && req.kind !== 'agent' && !req.tool) return null;
    const reach = policy.deniedTiers.find((t) => t === 'network' || t === 'external');
    if (reach) return `Policy denies the ${reach} tier, and ${req.tool ? 'an MCP tool call reaches outside' : req.kind === 'http' ? 'an HTTP' : req.kind === 'browser' ? 'a browser' : req.kind === 'service' ? 'a service' : req.kind === 'notify' ? 'a notify' : 'a model'} step reaches over the network.`;
    if (req.kind === 'notify' && notifyUrl) { const why = egressRefusal(notifyUrl, policy); if (why) return `The notification address is refused: ${why}`; }
    if (req.kind === 'http' || req.kind === 'browser' || req.kind === 'service' || req.kind === 'notify' || req.tool) return null;
    if (policy.allowedModels === null) return null;
    const model = req.profileId ? modelOf(req.profileId) : null;
    if (!model || !policy.allowedModels.includes(model)) return `Policy allows only ${policy.allowedModels.join(', ') || 'no model'}; ${model ?? 'this profile'} is not among them.`;
    return null;
  };
}

// A step or agent tool call the effective policy names in approvalRequired waits for the person; a policy it cannot read asks too.
export function policyAsk({ policies }: Pick<GateDeps, 'policies'>): NonNullable<RuntimeBindings['threeWay']> {
  return async (req) => {
    const what = req.toolKey !== undefined ? `the agent's tool ${req.toolKey}` : `the step "${req.nodeId}"`;
    try {
      const policy = await policies.effective({ scope: req.scope, ...(req.projectId ? { projectId: req.projectId } : {}), ...(req.personaId ? { personaId: req.personaId } : {}) });
      const named = approvalRequiredFor(policy.approvalRequired, [req.kind, req.tool, bareToolName(req.tool), req.toolKey]);
      return named ? `Run ${what}? The policy asks the person before ${named}.` : null;
    } catch {
      return `Run ${what}? Whether the policy asks the person first could not be read. Approve only if you expect this to happen.`;
    }
  };
}

export interface SpendStopDeps {
  policies: GateDeps['policies'];
  runs: GateDeps['runs'];
  turnUsd: number;
}

// Between the model calls of an agent loop: a reason when one more call, counted at turnUsd while no price is known, would pass the step's own limit or the monthly cap.
export function spendStop({ policies, runs, turnUsd }: SpendStopDeps) {
  return async (req: { scope: GateRequest['scope']; projectId: string | null; turns: number; limitUsd?: number; spentUsd?: number | null }): Promise<string | null> => {
    if (req.limitUsd) {
      const average = req.spentUsd != null && req.turns > 0 ? req.spentUsd / req.turns : turnUsd;
      const counted = (req.spentUsd ?? req.turns * turnUsd) + average;
      if (counted > req.limitUsd) return `Another model call would pass this step's limit of $${req.limitUsd.toFixed(2)} ($${counted.toFixed(2)} counted), so the agent stopped after ${req.turns} call${req.turns === 1 ? '' : 's'}.`;
    }
    const policy = await policies.effective({ scope: req.scope, ...(req.projectId ? { projectId: req.projectId } : {}) });
    if (policy.monthlyUsdCap === null) return null;
    const counted = (await runs.monthSpend(req.scope, monthStart(new Date()))) + (req.turns + 1) * turnUsd;
    if (counted <= policy.monthlyUsdCap) return null;
    return `Another model call would pass this month's workflow spending cap of $${policy.monthlyUsdCap.toFixed(2)} ($${counted.toFixed(2)} counted), so the agent stopped after ${req.turns} call${req.turns === 1 ? '' : 's'}.`;
  };
}

// What the badge on a run says about its limits: local-only when the network is denied, restricted when anything else narrows it. Anything it cannot establish counts as restricted.
export function policyTier(policy: Policy | null): PolicyTier {
  if (!policy) return 'restricted';
  if (policy.deniedTiers.some((t) => t === 'network' || t === 'external')) return 'local-only';
  const narrowed = policy.deniedTiers.length || policy.allowedModels !== null || policy.egressHosts.allow !== null || policy.egressHosts.deny.length || policy.monthlyUsdCap !== null || policy.approvalRequired.length;
  return narrowed ? 'restricted' : 'open';
}
