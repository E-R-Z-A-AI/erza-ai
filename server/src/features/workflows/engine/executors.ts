import { ALL_MODULES } from '../nodes/index.ts';
import type { StepExecutor } from './steps.ts';

export const APP_EXECUTORS: Record<string, StepExecutor> = Object.fromEntries(ALL_MODULES.map((m) => [m.spec.type, m.step]));
