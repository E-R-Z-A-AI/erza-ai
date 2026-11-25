import { RUNNER_STEPS } from '../nodes/runner.ts';

export const shipped = (type: string): boolean => type in RUNNER_STEPS;
