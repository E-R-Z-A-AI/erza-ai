import type { SkillChoice } from '../../../../../contracts/api.ts';
import type { SkillLibrary } from '../library.ts';
import { recommendSkills, routerTuning } from '../router.ts';

export function topMatch(library: SkillLibrary, request: string, enabledIds: string[] | null): SkillChoice | null {
  return recommendSkills(library.all(), { prompt: request, enabledIds, tuning: { ...routerTuning(library.config), limit: 1 } }).chosen[0] ?? null;
}
