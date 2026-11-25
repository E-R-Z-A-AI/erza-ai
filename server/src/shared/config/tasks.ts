import { int } from './parse.ts';

export interface TasksConfig {
  taskTitleChars: number;
  taskTextChars: number;
  taskListMax: number;
  taskItemChars: number;
  taskProtectedPaths: string[];
}

export function tasksConfig(env: NodeJS.ProcessEnv): TasksConfig {
  return {
    taskTitleChars: int(env, 'ACC_TASK_TITLE_CHARS', 200),
    taskTextChars: int(env, 'ACC_TASK_TEXT_CHARS', 8_000),
    taskListMax: int(env, 'ACC_TASK_LIST_MAX', 50),
    taskItemChars: int(env, 'ACC_TASK_ITEM_CHARS', 300),
    taskProtectedPaths: (env.ACC_TASK_PROTECTED_PATHS ?? '.agents/decisions,.agents/tasks,.claude,.codex,.git,src/BuildingBlocks').split(',').map((p) => p.trim()).filter(Boolean),
  };
}
