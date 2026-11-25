import type { AgileSettings, ProjectAgile } from '../../../../contracts/iterations.ts';
import type { AgileConfig } from '../../shared/config/agile.ts';

// A project's own choice wins; what it leaves unset follows the instance default.
export const settingsOf = (own: ProjectAgile | undefined, config: Pick<AgileConfig, 'agileIterationsEnabled' | 'agileReviewLimit'>): AgileSettings =>
  ({ iterations: own?.iterations ?? config.agileIterationsEnabled, reviewLimit: own?.reviewLimit ?? config.agileReviewLimit });
