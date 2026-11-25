import { next, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = { run: () => next, idempotent: true };
