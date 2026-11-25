import type { StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = { run: () => ({ port: null }), idempotent: true };
