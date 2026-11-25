import type { StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = { run: () => ({ port: 'next' }), idempotent: true };
