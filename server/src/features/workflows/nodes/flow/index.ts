import type { NodeModule } from '../module.ts';
import { node as router } from './router/index.ts';
import { node as join } from './join/index.ts';
import { node as loop } from './loop/index.ts';
import { node as end } from './end/index.ts';
import { node as wait } from './wait/index.ts';
import { node as foreach } from './foreach/index.ts';
import { node as subworkflow } from './subworkflow/index.ts';
import { node as until } from './until/index.ts';
import { node as map } from './map/index.ts';
import { node as waitEvent } from './wait_event/index.ts';
import { node as aiRouter } from './ai_router/index.ts';
import { node as guard } from './guard/index.ts';

export const MODULES: readonly NodeModule[] = [router, join, loop, end, wait, foreach, subworkflow, until, map, waitEvent, aiRouter, guard];
