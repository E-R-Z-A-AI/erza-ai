import type { StepExecutor } from '../../engine/steps.ts';
import { step as httpRequest } from './http-request/step.ts';

export const STEPS: Record<string, StepExecutor> = {
  'http.request': httpRequest,
};
