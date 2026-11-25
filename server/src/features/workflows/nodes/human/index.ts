import type { NodeModule } from '../module.ts';
import { node as approval } from './approval/index.ts';

export const MODULES: readonly NodeModule[] = [approval];
