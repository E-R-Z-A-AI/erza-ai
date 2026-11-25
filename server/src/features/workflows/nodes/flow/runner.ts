import type { StepExecutor } from '../../engine/steps.ts';
import { step as router } from './router/step.ts';
import { step as join } from './join/step.ts';
import { step as loop } from './loop/step.ts';
import { step as end } from './end/step.ts';
import { step as until } from './until/step.ts';
import { step as guard } from './guard/step.ts';
import { step as wait } from './wait/step.ts';
import { step as foreach } from './foreach/step.ts';
import { step as aiRouter } from './ai_router/step.ts';
import { step as waitEvent } from './wait_event/step.ts';

export const STEPS: Record<string, StepExecutor> = {
  'flow.router': router,
  'flow.join': join,
  'flow.loop': loop,
  'flow.end': end,
  'flow.until': until,
  'flow.guard': guard,
  'flow.wait': wait,
  'flow.foreach': foreach,
  'flow.ai_router': aiRouter,
  'flow.wait_event': waitEvent,
};
