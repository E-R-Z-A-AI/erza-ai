import fs from 'node:fs';
import path from 'node:path';
import type { UpdateKind, VersionStatus } from '../contracts/api.ts';

export interface AppOwnership { desktopApp: boolean | undefined; stateFile: boolean }

export const hasShellState = (dataDir: string): boolean => fs.existsSync(path.join(dataDir, 'desktop', 'state.json'));

// null: go on. The installed app's server restarts itself through the app; nothing here ever starts a server for it.
export function appRefusal(kind: UpdateKind, { desktopApp, stateFile }: AppOwnership): string | null {
  const owned = desktopApp ?? stateFile;
  if (!owned) return null;
  if (kind === 'update') return 'These data belong to the installed ERZA app. Its updates come from a new installer; open the app, or install the new version. Updating from a source folder would replace the app with a server run from that folder.';
  if (desktopApp === true) return null;
  return 'These data belong to the installed ERZA app, and its server cannot restart itself through the app. Restart from the app: use the tray menu (Quit, then open ERZA again) or close and reopen it.';
}

export const ownership = (v: Pick<VersionStatus, 'desktopApp'> | null, dataDir: string): AppOwnership => ({ desktopApp: v?.desktopApp, stateFile: hasShellState(dataDir) });
