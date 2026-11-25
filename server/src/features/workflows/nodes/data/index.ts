import type { NodeModule } from '../module.ts';
import { node as set } from './set/index.ts';
import { node as codeRun } from './code-run/index.ts';
import { node as boardCard } from './board-card/index.ts';
import { node as notify } from './notify/index.ts';
import { node as transform } from './transform/index.ts';

export const MODULES: readonly NodeModule[] = [set, codeRun, boardCard, notify, transform];
