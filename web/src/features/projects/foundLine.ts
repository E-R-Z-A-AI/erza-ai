import type { ProjectInspection } from '../../../../contracts/api.ts';

export const foundLine = (f: ProjectInspection): string =>
  f.git ? `A git repository. It will be added as a software project named ${f.name}.` : `A plain folder, no git. It will be added as a general project named ${f.name}.`;
