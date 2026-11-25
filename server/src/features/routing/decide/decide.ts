import { randomUUID } from 'node:crypto';
import type { Executor, RoutingDecision, RoutingFactor, RoutingMode, RoutingSkip, WorkRequest } from '../../../../../contracts/api.ts';
import { candidatesOf, entryFor, tierOf } from '../executors/candidates.ts';
import { skipOf, weakerAttended, type Ctx } from '../executors/eligible.ts';
import { policyHash } from '../policy/store.ts';
import { oneUp, rankOf } from '../policy/tiers.ts';
import { estimateFor, spendFor } from './estimate.ts';
import { explain } from './explain.ts';
import { myAgent, myPersona, myPicks, myTier } from './my-rules.ts';
import type { HeldDecisions } from './held.ts';
import { ordered, payerFactor, pickFrom } from './pick.ts';
import { planTier } from './plan.ts';
import { readWork } from './read.ts';
import { typedReading } from './typed.ts';
import type { Candidate, Read, RouterDeps } from './types.ts';

const FAULT = { code: 'routing-unavailable', text: 'Routing could not decide, so this starts the way it did before routing.' };
const NO_NAMED = { code: 'no-named-models', text: 'None of these agents lists a named model, so routing cannot choose one and this starts the way it did before routing.' };
const NO_READ: Read = { kind: 'unknown', kindWhy: 'routing is off', size: 'M', sizeWhy: 'routing is off', critical: false, domain: null, risk: [] };

function bare(id: string, mode: RoutingMode, req: WorkRequest, legacy: Executor | null, factors: RoutingFactor[], reason: string, policy = ''): RoutingDecision {
  return {
    id, at: new Date().toISOString(), mode, policy, source: req.source, read: { ...NO_READ, decidedBy: 'rules' }, floor: '', target: '', chosen: legacy, picked: null, legacy,
    reason, factors, skipped: [], estimate: { usd: null, lowUsd: null, highUsd: null, legacyUsd: null, basis: 'unknown' }, alternatives: { up: null, down: null }, needsPerson: null,
    attempt: (req.attempts?.length ?? 0) + 1, pinned: false, belowFloor: false, label: '', tierLabel: null, effort: null,
  };
}

const legacyOf = (req: WorkRequest): Executor | null => (req.legacy ? { profileId: req.legacy.profileId, runtime: req.legacy.profileId, model: req.legacy.model, tier: null, effortProfile: null, personaId: req.personaId ?? null } : null);

async function run(deps: RouterDeps, held: HeldDecisions, req: WorkRequest, id: string): Promise<RoutingDecision> {
  const mode = deps.policy.mode(req.source, req.projectId, req.personaId);
  const legacyBare = legacyOf(req);
  if (mode === 'off') return bare(id, 'off', req, legacyBare, [], 'Routing is off, so this starts the way it did before routing.');
  const policy = deps.policy.effective(req.projectId, req.personaId);
  const hash = policyHash(policy);
  const fromRules = readWork(req, policy, deps);
  const typedOut = await typedReading(deps, req, fromRules, policy);
  const read = typedOut?.read ?? fromRules;
  const ex = req.personaId ? deps.policy.executorsOf(req.personaId) : undefined;
  const raised = planTier(req, read, policy);
  const minTier = ex?.mode === 'routed' && ex.minTier && rankOf(policy, ex.minTier) > rankOf(policy, raised.floor) ? ex.minTier : null;
  let plan = minTier ? { ...raised, floor: minTier, target: rankOf(policy, minTier) > rankOf(policy, raised.target) ? minTier : raised.target, ruleRaised: true, floorFactors: [...raised.floorFactors, { code: 'persona-min-tier', text: `This persona asks for ${minTier} at least.` }] } : raised;
  const mine = myPicks(policy.myRules ?? [], req, read);
  if (mine.tier) { const t = myTier(mine.tier, plan.floor, policy); plan = { ...plan, target: t.target, floorFactors: [...plan.floorFactors, t.factor] }; }
  const ambiguous = policy.rules.find((r) => r.id === 'ambiguous');
  if (typedOut?.ambiguous && ambiguous?.on) plan = { ...plan, target: oneUp(policy, plan.target), floorFactors: [...plan.floorFactors, { code: 'ambiguous', text: ambiguous.text }] };
  const effort = plan.effort ?? policy.kinds[read.kind].effort;
  const effortOf = (profileId: string) => req.pinned?.profileId === profileId && req.pinned.effortProfile ? req.pinned.effortProfile : effort;
  const choices = await deps.choices();
  const all = candidatesOf(choices, deps.catalog(), policy, effortOf, req.personaId ?? null);
  const legacyCandidate = req.legacy ? all.find((c) => c.executor.profileId === req.legacy!.profileId) ?? null : null;
  const legacy: Executor | null = legacyCandidate ? { ...legacyCandidate.executor, model: req.legacy!.model ?? legacyCandidate.executor.model } : legacyBare;
  const allowed = req.within ? new Set(req.within) : null;
  const pool = allowed ? all.filter((c) => allowed.has(c.executor.profileId)) : all;
  if (pool.length && pool.every((c) => c.executor.model === null)) return bare(id, 'on', req, legacy, [NO_NAMED], NO_NAMED.text);
  const x: Ctx = { req, read, policy, floor: plan.floor, deps, legacy: legacy ? deps.descriptor(legacy.runtime) : null, reference: legacyCandidate };
  const skipped: RoutingSkip[] = [];
  const eligible: Candidate[] = [];
  const skippedBy = new Map<string, string>();
  for (const c of pool) {
    const v = c.executor.model === null ? { code: 'no-model', reason: 'it runs whichever model its runtime defaults to; pick a named model to have it routed' } : skipOf(c, x);
    if (v) { skipped.push({ profileId: c.executor.profileId, label: c.label, code: v.code, reason: v.reason }); skippedBy.set(c.executor.profileId, v.code); } else eligible.push(c);
  }
  const strategyOn = deps.config.routingStrategy === 'expected-cost' && deps.config.routingPersonUsdPerHour > 0;
  const cost = (c: Candidate) => (strategyOn ? spendFor(deps, policy, c.executor, read.kind, read.size, req, legacy).usd : null);
  const askAbove = deps.config.routingAskAboveTier;
  const picked = pickFrom({ eligible, skippedBy }, plan.target, plan.floor, read.kind, policy, askAbove, deps, cost);
  const factors: RoutingFactor[] = [
    { code: 'kind', text: read.kindWhy }, { code: 'size', text: read.sizeWhy },
    { code: 'table', text: `The work table puts ${read.kind} work of size ${read.size} at ${policy.table[read.kind][read.size]}.` },
    ...plan.floorFactors, ...picked.factors,
  ];
  let best = picked.chosen;
  if (mine.agent) { const a = myAgent(mine.agent, eligible, skipped); best = a.named ?? best; factors.push(a.factor); }
  let needsPerson: RoutingDecision['needsPerson'] = null;
  if (!best) needsPerson = 'no-candidate';
  else if (rankOf(policy, best.executor.tier) > rankOf(policy, askAbove)) {
    if (req.attended) { needsPerson = 'above-ask-tier'; factors.push({ code: 'ask-tier', text: `${best.executor.tier} always needs your click.` }); }
    else {
      const within = eligible.filter((c) => rankOf(policy, c.executor.tier) <= rankOf(policy, askAbove) && rankOf(policy, c.executor.tier) >= rankOf(policy, plan.floor));
      const top = Math.max(-1, ...within.map((c) => rankOf(policy, c.executor.tier)));
      best = ordered(within.filter((c) => rankOf(policy, c.executor.tier) === top), read.kind, policy, deps, cost)[0] ?? null;
      factors.push({ code: 'ask-tier', text: best ? `Nobody is watching, so it stays at ${best.executor.tier} instead of asking.` : 'Nobody is watching and nothing below the click tier fits, so it waits.' });
      if (!best) needsPerson = 'no-candidate';
    }
  }
  if (best && weakerAttended(best, x)) { needsPerson ??= 'weaker-runtime'; factors.push({ code: 'weaker-runtime', text: `${best.label} holds back less than the agent you usually use.` }); }
  const paid = payerFactor(best, pool, skipped, deps.config.routingPayerOrder);
  if (paid) factors.push(paid);
  if (best) factors.push({ code: 'order', text: `${best.label} is the first ${best.executor.tier} agent that can take it.` });

  const pin = req.pinned?.profileId ? all.find((c) => c.executor.profileId === req.pinned!.profileId) : undefined;
  let chosen: Executor | null = best?.executor ?? null;
  let belowFloor = false;
  let pinnedNote: string | null = null;
  if (pin) {
    const model = req.pinned!.model ?? pin.executor.model;
    const tier = tierOf(entryFor(deps.catalog(), model), choices.find((c) => c.profile.id === pin.executor.profileId)!, policy);
    chosen = { ...pin.executor, model, tier };
    belowFloor = tier !== null && rankOf(policy, tier) < rankOf(policy, plan.floor);
    if (belowFloor && req.pinned!.by === 'agent' && plan.ruleRaised) { needsPerson = 'agent-pin-below-floor'; chosen = null; }
    else if (belowFloor) factors.push({ code: 'below-floor', text: `${pin.label} is ${tier}, below the floor of ${plan.floor} for this work.` });
    pinnedNote = best && best.executor.profileId !== pin.executor.profileId ? `${req.pinned!.by === 'person' ? 'You chose' : 'It is set to use'} ${pin.label}; routing would use ${best.label}.` : null;
    if (needsPerson && needsPerson !== 'agent-pin-below-floor') needsPerson = null;
  }
  const as = mine.persona && !req.personaId ? myPersona(mine.persona, req, deps) : null;
  if (as) factors.push(as.factor);
  const persona = as?.persona;
  const finalTier = chosen?.tier ?? null;
  const estimate = estimateFor(deps, policy, chosen, legacy, read.kind, read.size, req);
  const up = [...eligible].filter((c) => finalTier && rankOf(policy, c.executor.tier) > rankOf(policy, finalTier)).sort((a, b) => rankOf(policy, a.executor.tier) - rankOf(policy, b.executor.tier))[0] ?? null;
  const down = [...eligible].filter((c) => finalTier && rankOf(policy, c.executor.tier) < rankOf(policy, finalTier) && rankOf(policy, c.executor.tier) >= rankOf(policy, plan.floor)).sort((a, b) => rankOf(policy, b.executor.tier) - rankOf(policy, a.executor.tier))[0] ?? null;
  const attempts = req.attempts ?? [];
  const decision: RoutingDecision = {
    id, at: new Date().toISOString(), mode, policy: hash, source: req.source, read: { ...read, decidedBy: typedOut && Object.values(typedOut.typed.answers).some((a) => a.used) ? 'rules+decisions' : 'rules', ...(typedOut ? { typed: typedOut.typed } : {}) }, floor: plan.floor, target: plan.target,
    chosen, picked: best?.executor ?? null, legacy, reason: explain(read, plan.target, factors, pinnedNote, chosen !== null), factors, skipped, estimate,
    alternatives: { up: up?.executor ?? null, down: down?.executor ?? null }, needsPerson, attempt: attempts.length + 1, pinned: !!pin, belowFloor,
    label: chosen ? `${pin?.label ?? best?.label ?? chosen.profileId}` : '', tierLabel: finalTier, effort: chosen?.effortProfile ?? effort,
    ...(persona ? { persona } : {}),
  };
  held.remember(decision, policy.tiers, Object.fromEntries(all.map((c) => [c.executor.profileId, c.executor.tier])));
  return decision;
}

// A fault in any step returns the pick the start would have had without routing.
export async function decide(deps: RouterDeps, held: HeldDecisions, req: WorkRequest): Promise<RoutingDecision> {
  const id = randomUUID();
  try { return await run(deps, held, req, id); } catch (error) {
    console.warn(`Routing: ${error instanceof Error ? error.message : String(error)}`);
    const legacy = legacyOf(req);
    return { ...bare(id, 'on', req, legacy, [FAULT], FAULT.text), picked: legacy };
  }
}
