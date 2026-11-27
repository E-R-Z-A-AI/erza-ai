import os from 'node:os';
import path from 'node:path';
import { isWithin, PathError } from '../../shared/paths.ts';

export interface ProtectedFolders { dataDir: string; homeSecretPaths: string[]; projectsHome: string }

// A project folder is where agents work freely, so it may not be ERZA's own data, the home folder, a drive root or a secret.
export function refuseUnsafeFolder(folder: string, { dataDir, homeSecretPaths, projectsHome }: ProtectedFolders, home: string = os.homedir()): void {
  if (path.parse(folder).root === folder) throw new PathError(`${folder} is a whole drive. Choose a folder inside it.`);
  if (isWithin(folder, home)) throw new PathError(`${folder} is your home folder or contains it. Choose a project folder inside it.`);
  const insideData = isWithin(dataDir, folder) && !isWithin(projectsHome, folder);
  if (isWithin(folder, dataDir) || insideData) throw new PathError("That folder is ERZA's own data folder or holds it. Agents never work there.");
  const secret = homeSecretPaths.find((s) => isWithin(folder, s) || isWithin(s, folder));
  if (secret) throw new PathError(`${folder} holds or is inside ${secret}, where credentials are kept.`);
}
