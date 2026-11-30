import { chooseAddProject, type AddProjectMode } from '../../shared/draft.ts';

export const ADD_PROJECT_EVENT = 'erza:add-project';

// task: what the folder is wanted for; it waits in a new chat of the folder chosen.
export function requestAddProject(mode?: AddProjectMode, task?: string): void {
  if (mode) chooseAddProject(mode);
  window.dispatchEvent(new CustomEvent<string | null>(ADD_PROJECT_EVENT, { detail: task ?? null }));
}
