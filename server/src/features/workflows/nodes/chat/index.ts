import type { NodeModule } from '../module.ts';
import { node as reply } from './reply/index.ts';
import { node as replyWait } from './reply_wait/index.ts';
import { node as handoff } from './handoff/index.ts';

export const MODULES: readonly NodeModule[] = [reply, replyWait, handoff];
