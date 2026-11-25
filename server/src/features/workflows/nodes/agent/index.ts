import type { NodeModule } from '../module.ts';
import { node as persona } from './persona/index.ts';
import { node as loop } from './loop/index.ts';
import { node as dispatch } from './dispatch/index.ts';

export const MODULES: readonly NodeModule[] = [persona, loop, dispatch];
