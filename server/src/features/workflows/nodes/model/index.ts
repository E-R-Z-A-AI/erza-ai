import type { NodeModule } from '../module.ts';
import { node as call } from './call/index.ts';
import { node as askTyped } from './ask-typed/index.ts';

export const MODULES: readonly NodeModule[] = [call, askTyped];
