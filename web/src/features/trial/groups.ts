import type { TrialSection } from '../../../../contracts/api.ts';

export const TRIAL_TABS = ['verdict', 'work', 'care', 'learning'] as const;
export type TrialTab = (typeof TRIAL_TABS)[number];
export const TRIAL_TAB_LABEL: Record<TrialTab, string> = { verdict: 'Your verdict', work: 'Work and cost', care: 'Safety and checks', learning: 'Knowledge and skills' };
const HOME: Record<string, TrialTab> = {
  usefulness: 'verdict', reading: 'verdict', sessions: 'work', tools: 'work', limits: 'work', approvals: 'care', restore: 'care', verification: 'care', search: 'learning', skills: 'learning', memory: 'learning', auto: 'learning',
};

// A section the page does not know yet still shows, under the last tab.
export const sectionsOf = (sections: TrialSection[], tab: TrialTab): TrialSection[] => sections.filter((s) => (HOME[s.id] ?? 'learning') === tab);
