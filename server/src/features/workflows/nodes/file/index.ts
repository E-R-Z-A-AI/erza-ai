import type { NodeModule } from '../module.ts';
import { node as convert } from './convert/index.ts';
import { node as extract } from './extract/index.ts';
import { node as read } from './read/index.ts';
import { node as write } from './write/index.ts';

export const MODULES: readonly NodeModule[] = [extract, convert, read, write];
