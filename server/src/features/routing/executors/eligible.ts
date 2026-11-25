import type { ProviderDescriptor, RoutingPolicy, TaskKind, WorkRequest } from '../../../../../contracts/api.ts';
import { spendFor } from '../decide/estimate.ts';
import type { Candidate, Read, RouterDeps } from '../decide/types.ts';
import { rankOf } from '../policy/tiers.ts';

export interface Verdict { code: string; reason: string }
export interface Ctx { req: WorkRequest; read: Read; policy: RoutingPolicy; floor: string; deps: RouterDeps; legacy: ProviderDescriptor | null; reference: Candidate | null }
type Check = (c: Candidate, x: Ctx) => Verdict | null;

const ruleOn = (p: RoutingPolicy, id: string) => p.rules.find((r) => r.id === id)?.on === true;
const SESSION_NEEDS: Record<string, (c: Candidate) => boolean> = { vision: (c) => c.entry?.vision === true };

function enforcement(d: ProviderDescriptor | null): number {
  if (!d) return 0;
  return [d.capabilities.approvals, d.capabilities.floorsTools === true, d.capabilities.hookEvents, d.study?.enforced === true].filter(Boolean).length;
}

const policyModel: Check = (c, x) => {
  const allowed = x.deps.limits(x.req.projectId).allowedModels;
  const model = c.executor.model;
  if (!allowed || !allowed.length || !model || allowed.includes(model)) return null;
  return { code: 'policy-model', reason: `this project's policy does not allow ${model}` };
};
const consent: Check = (c, x) => { const why = x.deps.consent(c.executor.profileId); return why ? { code: 'consent', reason: why } : null; };
const persona: Check = (c, x) => {
  if (!x.req.personaId) return null;
  const why = x.deps.personaRefusal(x.req.personaId, c.executor.profileId, x.req.mode);
  return why ? { code: 'persona', reason: why } : null;
};
const mode: Check = (c, x) => {
  if (!x.req.mode) return null;
  const d = x.deps.descriptor(c.executor.runtime);
  return d && !d.modes.some((m) => m.value === x.req.mode) ? { code: 'mode', reason: `${d.name} has no ${x.req.mode} mode` } : null;
};
// Work that must stay read-only never goes to a mode that may still run commands ERZA cannot check.
const readOnly: Check = (c, x) => {
  const d = x.deps.descriptor(c.executor.runtime);
  const study = x.deps.study?.(x.req.projectId) === true;
  const why = study ? 'study mode' : x.read.kind === 'review' ? 'review work' : null;
  const run = d && why ? d.modes.find((m) => m.value === (study ? d.study?.mode : x.req.mode ?? d.defaultMode)) : undefined;
  return run?.unchecked ? { code: 'read-only', reason: `${run.unchecked} So it is not used for ${why}.` } : null;
};
const weaker: Check = (c, x) => {
  if (!x.legacy) return null;
  const d = x.deps.descriptor(c.executor.runtime);
  if (enforcement(d) >= enforcement(x.legacy) || x.req.attended) return null;
  return { code: 'weaker-runtime', reason: `${d?.name ?? c.executor.runtime} holds back less than ${x.legacy.name}, and nobody is watching this work` };
};
const state: Check = (c) => {
  if (c.stateKind === 'ready' || c.stateKind === 'unknown') return null;
  return { code: 'state', reason: c.stateDetail || `it is ${c.stateKind}` };
};
const capability: Check = (c, x) => {
  if (c.entry && c.entry.toolCalling !== true && ruleOn(x.policy, 'needs-tools')) return { code: 'capability', reason: 'it cannot call tools, so it cannot read or change files' };
  if (c.entry && c.entry.contextTokens && x.read.size === 'XL' && c.entry.contextTokens < x.deps.config.agentLocalMinContext) return { code: 'capability', reason: 'its context is too small for work this large' };
  const missing = (x.req.needs ?? []).find((n) => SESSION_NEEDS[n] && !SESSION_NEEDS[n]!(c));
  return missing ? { code: 'capability', reason: `it does not support ${missing}` } : null;
};
const rated: Check = (c, x) => {
  if (!c.executor.tier) return ruleOn(x.policy, 'unrated') ? { code: 'unrated', reason: 'it has no tier, so it is used only when you pick it yourself' } : null;
  const kinds = c.entry?.kinds;
  return kinds && !kinds.includes(x.read.kind) ? { code: 'kind', reason: `its settings do not list ${x.read.kind} work` } : null;
};
const local: Check = (c, x) => {
  if (!c.local || !ruleOn(x.policy, 'local-kinds')) return null;
  const { autoLocal, autoLocalKinds } = x.deps.config;
  if (!autoLocal) return { code: 'local', reason: 'local models are off for routing in settings' };
  const kind: TaskKind = x.read.kind;
  if (!autoLocalKinds.includes(kind)) return { code: 'local', reason: `a local model is not trusted with ${kind} work` };
  if (!x.req.attended || x.read.critical) return { code: 'local', reason: 'a local model takes only watched work that is not critical' };
  return null;
};
const belowFloor: Check = (c, x) => (rankOf(x.policy, c.executor.tier) < rankOf(x.policy, x.floor) ? { code: 'below-floor', reason: `it is ${c.executor.tier}, and this work needs ${x.floor} or above` } : null);
const budget: Check = (c, x) => {
  const { usd } = spendFor(x.deps, x.policy, c.executor, x.read.kind, x.read.size, x.req, x.reference?.executor ?? null);
  if (usd === null) return null;
  const lim = x.deps.limits(x.req.projectId);
  const left = [x.req.budgetUsd, lim.dayUsdLeft, lim.monthlyUsdLeft, x.req.personaId ? x.deps.personaBudgetLeft(x.req.personaId) : null].filter((n): n is number => typeof n === 'number');
  const cap = left.length ? Math.min(...left) : null;
  return cap !== null && usd > cap ? { code: 'budget', reason: `it would cost about $${usd.toFixed(2)} and $${Math.max(0, cap).toFixed(2)} is left` } : null;
};

const CHECKS: Check[] = [policyModel, consent, persona, mode, readOnly, weaker, state, capability, rated, local, belowFloor, budget];

export function skipOf(c: Candidate, x: Ctx): Verdict | null {
  for (const check of CHECKS) { const v = check(c, x); if (v) return v; }
  return null;
}

export const weakerAttended = (c: Candidate, x: Ctx): boolean => !!x.legacy && x.req.attended && enforcement(x.deps.descriptor(c.executor.runtime)) < enforcement(x.legacy);
