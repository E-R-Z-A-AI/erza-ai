import type { StepExecutor } from '../../engine/steps.ts';
import { step as approval } from './approval/step.ts';

export const STEPS: Record<string, StepExecutor> = {
  'human.approval': approval,
};
