import type { NodeModule } from '../module.ts';
import { node as projectFiles } from './project-files/index.ts';
import { node as kitTasks } from './kit-tasks/index.ts';
import { node as boardCards } from './board-cards/index.ts';
import { node as boardCardCreate } from './board-card-create/index.ts';
import { node as boardReady } from './board-ready/index.ts';
import { node as gitIntegrate } from './git-integrate/index.ts';
import { node as projectAccept } from './project-accept/index.ts';

export const MODULES: readonly NodeModule[] = [projectFiles, kitTasks, boardCards, boardCardCreate, boardReady, gitIntegrate, projectAccept];
