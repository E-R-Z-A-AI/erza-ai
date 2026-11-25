import type { KitTaskView } from '../../../../contracts/board.ts';
import type { Config } from '../../shared/config.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import type { TaskInstructions } from './instructions.ts';
import { findKitTask, listKitTasks, type KitReadLimits } from './kit.ts';

export function kitSource(config: Config, registry: ProjectRegistry, instructions: TaskInstructions): { find: (projectId: string, ref: string) => KitTaskView | null; list: (projectId: string) => KitTaskView[] } {
  const limits: KitReadLimits = {
    fileChars: config.fileLimitChars, tasksMax: config.boardKitTasksMax, criteriaMax: config.boardCriteriaMax,
    criterionChars: config.boardCriterionChars, reasonChars: config.boardKitReasonChars,
  };
  const owned = (id: string, v: KitTaskView): KitTaskView => ({ ...v, instructions: instructions.get(id, v.ref) });
  return {
    find: (id, ref) => { const v = findKitTask(registry.require(id).path, ref, limits); return v && owned(id, v); },
    list: (id) => listKitTasks(registry.require(id).path, limits).map((v) => owned(id, v)),
  };
}
