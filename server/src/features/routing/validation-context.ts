import type { RouterDeps } from './decide/types.ts';
import { entryFor } from './executors/candidates.ts';
import type { ValidateContext } from './policy/validate.ts';

export async function validationContext(deps: RouterDeps): Promise<ValidateContext> {
  const choices = await deps.choices();
  const tiers = deps.policy.base().tiers;
  return {
    profileIds: new Set(choices.map((c) => c.profile.id)), effortProfiles: new Set(deps.config.effortProfiles.map((p) => p.id)),
    myRulesMax: deps.config.routingMyRulesMax, ruleTextChars: deps.config.routingRuleTextChars, instructionsMaxChars: deps.config.routingInstructionsMaxChars,
    availableTiers: new Set(choices.filter((c) => c.state.kind === 'ready').flatMap((c) => { const t = entryFor(deps.catalog(), c.profile.model)?.tier; return t && tiers.includes(t) ? [t] : []; })),
  };
}
