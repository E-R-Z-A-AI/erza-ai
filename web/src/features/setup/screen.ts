import type { HealthResponse, ProjectListItem, SetupRow, SetupScreenResponse, SetupStepId } from '../../../../contracts/api.ts';
import type { CommandAsk } from './CommandDialog.tsx';
import type { SetupWords } from './words.ts';

// Every row on a screen already there: nothing to install, sign in to or skip.
export const allReady = (rows: SetupRow[]) => rows.length > 0 && rows.every((r) => r.state === 'pass');

export interface ScreenProps {
  data: SetupScreenResponse;
  w: SetupWords;
  skipped: string[];
  onSkip: (id: string, skip: boolean) => void;
  onAsk: (ask: CommandAsk) => void;
  recheck: () => Promise<void>;
  checking: boolean;
  watching: string[];
  goTo: (step: SetupStepId) => void;
  projects: ProjectListItem[];
  health: HealthResponse | null;
  reloadProjects: () => Promise<void>;
}
