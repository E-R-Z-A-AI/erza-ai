import type { StepExecutor } from '../../engine/steps.ts';
import { step as manual } from './manual/step.ts';
import { step as chat } from './chat/step.ts';
import { step as webhook } from './webhook/step.ts';

export const STEPS: Record<string, StepExecutor> = {
  'trigger.manual': manual,
  'trigger.chat': chat,
  'trigger.webhook': webhook,
};
