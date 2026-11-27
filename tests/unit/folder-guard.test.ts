import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { refuseUnsafeFolder } from '../../server/src/features/projects/folder-guard.ts';

const home = path.join(path.parse(os.tmpdir()).root, 'users', 'me');
const protectedPaths = { dataDir: path.join(home, 'data'), homeSecretPaths: [path.join(home, '.ssh')], projectsHome: path.join(home, 'data', 'projects-home') };
const refuses = (folder: string, why: RegExp) => expect(() => refuseUnsafeFolder(folder, protectedPaths, home)).toThrow(why);

describe('which folders may be registered as a project', () => {
  it('refuses a drive root, the home folder, what holds it, the data folder, and credential folders', () => {
    refuses(path.parse(home).root, /whole drive/);
    refuses(home, /home folder/);
    refuses(path.dirname(home), /home folder/);
    refuses(protectedPaths.dataDir, /data folder/);
    refuses(path.join(protectedPaths.dataDir, 'sub'), /data folder/);
    refuses(protectedPaths.homeSecretPaths[0]!, /credentials/);
    refuses(path.join(home, '.ssh', 'keys'), /credentials/);
  });

  it('accepts an ordinary folder inside the home folder, and one inside a projects home that sits in the data folder', () => {
    expect(() => refuseUnsafeFolder(path.join(protectedPaths.projectsHome, 'new'), protectedPaths, home)).not.toThrow();
    expect(() => refuseUnsafeFolder(path.join(home, 'repos', 'app'), protectedPaths, home)).not.toThrow();
  });
});
