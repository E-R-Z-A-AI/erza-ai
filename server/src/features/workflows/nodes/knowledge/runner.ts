import type { StepExecutor } from '../../engine/steps.ts';
import { step as answer } from './answer/step.ts';
import { step as search } from './search/step.ts';

export const STEPS: Record<string, StepExecutor> = {
  'knowledge.answer': answer,
  'knowledge.search': search,
};
