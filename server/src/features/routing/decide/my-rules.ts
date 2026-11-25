import type { MyRule, RoutingDecision, RoutingFactor, RoutingPolicy, RoutingSkip, WorkRequest } from '../../../../../contracts/api.ts';
import { splitWords } from '../kinds.ts';
import { rankOf } from '../policy/tiers.ts';
import type { Candidate, Read, RouterDeps } from './types.ts';

export interface MyPicks { tier: MyRule | null; agent: MyRule | null; persona: MyRule | null }

function said(rule: MyRule, text: string, tokens: Set<string>): boolean {
  return rule.when.words!.some((w) => { const word = w.toLowerCase().trim(); return word.includes(' ') ? text.includes(word) : tokens.has(word); });
}

function holds(rule: MyRule, req: WorkRequest, read: Read, text: string, tokens: Set<string>): boolean {
  const w = rule.when;
  if (w.kinds?.length && !w.kinds.includes(read.kind)) return false;
  if (w.sizes?.length && !w.sizes.includes(read.size)) return false;
  if (w.domain?.length && !(read.domain && w.domain.includes(read.domain))) return false;
  // Words from outside (an import, a webhook, a form) never steer a pick (red line 5).
  if (w.words?.length && (!req.trusted || !said(rule, text, tokens))) return false;
  return true;
}

// The first matching rule for each action, in order: the project's own rules, then the ones from Settings.
export function myPicks(rules: MyRule[], req: WorkRequest, read: Read): MyPicks {
  const text = req.text.toLowerCase();
  const tokens = new Set(splitWords(req.text));
  const matching = rules.filter((r) => holds(r, req, read, text, tokens));
  return { tier: matching.find((r) => r.then.tier) ?? null, agent: matching.find((r) => r.then.agent) ?? null, persona: matching.find((r) => r.then.persona) ?? null };
}

// A rule's tier is clamped to the floor, so it can choose a lighter tier than the table but never go under a hard rule.
export function myTier(rule: MyRule, floor: string, policy: RoutingPolicy): { target: string; factor: RoutingFactor } {
  const asked = rule.then.tier!;
  if (rankOf(policy, asked) < rankOf(policy, floor)) return { target: floor, factor: { code: 'my-rule-tier', text: `Your rule "${rule.text}" asks for ${asked}, but this work needs ${floor} at least.` } };
  return { target: asked, factor: { code: 'my-rule-tier', text: `Your rule "${rule.text}" puts it at ${asked}.` } };
}

// A named agent is used only when it passed every check, the floor included.
export function myAgent(rule: MyRule, eligible: Candidate[], skipped: RoutingSkip[]): { named: Candidate | null; factor: RoutingFactor } {
  const named = eligible.find((c) => c.executor.profileId === rule.then.agent) ?? null;
  if (named) return { named, factor: { code: 'my-rule-agent', text: `Your rule "${rule.text}" names ${named.label}.` } };
  const why = skipped.find((s) => s.profileId === rule.then.agent)?.reason ?? 'it is not one of the agents this work may use';
  return { named, factor: { code: 'my-rule-agent', text: `Your rule "${rule.text}" names an agent that cannot take this: ${why}.` } };
}

export function myPersona(rule: MyRule, req: WorkRequest, deps: RouterDeps): { persona: RoutingDecision['persona']; factor: RoutingFactor } {
  const id = rule.then.persona!;
  if (deps.personaPlaced && !deps.personaPlaced(id, req.projectId)) return { persona: undefined, factor: { code: 'my-rule-persona', text: `Your rule "${rule.text}" names a persona that is not placed in this project, so it is not used.` } };
  return { persona: { id, rule: rule.text }, factor: { code: 'my-rule-persona', text: `Your rule "${rule.text}" starts it as a persona; you can use an agent instead.` } };
}
