import type { StepExecutor } from '../engine/steps.ts';
import { STEPS as trigger } from './trigger/runner.ts';
import { STEPS as flow } from './flow/runner.ts';
import { STEPS as data } from './data/runner.ts';
import { STEPS as model } from './model/runner.ts';
import { STEPS as human } from './human/runner.ts';
import { STEPS as tool } from './tool/runner.ts';
import { STEPS as chat } from './chat/runner.ts';
import { STEPS as knowledge } from './knowledge/runner.ts';

export const RUNNER_STEPS: Record<string, StepExecutor> = { ...trigger, ...flow, ...data, ...model, ...human, ...tool, ...chat, ...knowledge };
