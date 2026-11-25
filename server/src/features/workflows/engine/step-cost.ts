import { isLocal } from '../../models/index.ts';
import type { ProfileModels } from './model-provider.ts';

export interface CostDeps extends ProfileModels { price?: (model: string | null | undefined) => { inPerM: number; outPerM: number } | null }

// Local endpoints cost nothing; a cloud model with no known price stays null so the reserve path applies.
export function callCost({ profiles, price }: CostDeps, profileId: string, inputTokens: number, outputTokens: number): number | null {
  const profile = profiles.resolve(profileId);
  if (profile?.launch?.baseUrl && isLocal(profile.launch.baseUrl)) return 0;
  const p = price?.(profile?.model);
  return p ? (inputTokens * p.inPerM + outputTokens * p.outPerM) / 1_000_000 : null;
}
