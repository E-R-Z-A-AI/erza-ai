import type { StepExecutor } from '../../engine/steps.ts';
import { step as call } from './call/step.ts';

export const STEPS: Record<string, StepExecutor> = {
  'model.call': call,
};
