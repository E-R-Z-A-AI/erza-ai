import { chooseAddProject, type AddProjectMode } from '../../shared/draft.ts';

export const ADD_PROJECT_EVENT = 'erza:add-project';

export function requestAddProject(mode?: AddProjectMode): void {
  if (mode) chooseAddProject(mode);
  window.dispatchEvent(new Event(ADD_PROJECT_EVENT));
}
