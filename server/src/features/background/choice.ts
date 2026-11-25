import type { BackgroundModelChoice, BackgroundSetting, ConsentPlan, ProjectConsent } from '../../../../contracts/background.ts';

export interface Chosen { profileId: string; capUsd: number | null }

// A consent's own choice wins; 'ask' there means the global one applies, and a global 'per-project' with nothing chosen runs nothing.
export function effectiveChoice(global: BackgroundModelChoice, consent: BackgroundModelChoice): BackgroundModelChoice {
  return consent.kind === 'ask' ? global : consent.kind === 'per-project' ? global : consent;
}

// The cheap profile does the summaries; a mixed choice carries its own monthly cap.
export function chosenProfile(choice: BackgroundModelChoice): Chosen | null {
  if (choice.kind === 'profile') return { profileId: choice.profileId, capUsd: null };
  if (choice.kind === 'mixed') return { profileId: choice.cheapProfileId, capUsd: choice.monthlyCapUsd };
  return null;
}

export const smallest = (...caps: (number | null)[]): number | null => caps.reduce<number | null>((a, c) => (c === null ? a : a === null ? c : Math.min(a, c)), null);

export const READS_CODE_GRAPH = 'The code graph of this project: the libraries, services and settings names found in its manifests, and its specs and decisions.';

// Exactly what the person is shown when asked, and stored with the answer.
export function consentPlan(decision: ProjectConsent['decision'], setting: BackgroundSetting, consent: BackgroundModelChoice, describe: (profileId: string) => string, estimate: (profileId: string) => number | null = () => null): ConsentPlan {
  if (decision === 'never') return { reads: [], sendsTo: null, estimatedUsd: null };
  const chosen = decision === 'allow' ? chosenProfile(effectiveChoice(setting.choice, consent)) : null;
  return { reads: [READS_CODE_GRAPH], sendsTo: chosen ? describe(chosen.profileId) : null, estimatedUsd: chosen ? estimate(chosen.profileId) : null };
}
