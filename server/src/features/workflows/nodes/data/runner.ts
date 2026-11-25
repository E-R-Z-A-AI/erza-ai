import type { StepExecutor } from '../../engine/steps.ts';
import { step as set } from './set/step.ts';

export const STEPS: Record<string, StepExecutor> = {
  'data.set': set,
};
