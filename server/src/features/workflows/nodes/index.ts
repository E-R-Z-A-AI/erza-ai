import type { NodeModule } from './module.ts';
import { MODULES as trigger } from './trigger/index.ts';
import { MODULES as flow } from './flow/index.ts';
import { MODULES as data } from './data/index.ts';
import { MODULES as model } from './model/index.ts';
import { MODULES as agent } from './agent/index.ts';
import { MODULES as human } from './human/index.ts';
import { MODULES as tool } from './tool/index.ts';
import { MODULES as knowledge } from './knowledge/index.ts';
import { MODULES as chat } from './chat/index.ts';
import { MODULES as file } from './file/index.ts';
import { MODULES as project } from './project/index.ts';

export const ALL_MODULES: readonly NodeModule[] = [...trigger, ...flow, ...data, ...model, ...agent, ...human, ...tool, ...knowledge, ...chat, ...file, ...project];
