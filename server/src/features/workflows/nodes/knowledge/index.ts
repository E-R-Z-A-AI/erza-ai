import type { NodeModule } from '../module.ts';
import { node as search } from './search/index.ts';
import { node as answer } from './answer/index.ts';
import { node as memorySearch } from './memory-search/index.ts';
import { node as memoryWrite } from './memory-write/index.ts';
import { node as ingest } from './ingest/index.ts';

export const MODULES: readonly NodeModule[] = [search, answer, memorySearch, memoryWrite, ingest];
