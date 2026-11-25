import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';

// The person's own Claude, Codex and ERZA files; a test that writes there changes the real machine (see commit e022cd2).
const home = os.homedir();
const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
export const REAL_HOME_ROOTS = [
  path.join(home, '.claude'), path.join(home, '.claude.json'), path.join(home, '.codex'), path.join(home, 'AgentWorkspace'),
  path.join(local, 'agent-command-center'),
].map((p) => path.resolve(p).toLowerCase());

export function isRealHome(target: fs.PathLike | number): boolean {
  if (typeof target === 'number') return false;
  const resolved = path.resolve(target instanceof URL ? target.pathname : String(target)).toLowerCase();
  return REAL_HOME_ROOTS.some((root) => resolved === root || resolved.startsWith(root + path.sep) || resolved.startsWith(`${root}.`));
}

function refuse(op: string, target: fs.PathLike | number): void {
  if (isRealHome(target)) throw new Error(`A test tried to ${op} ${String(target)}, which is the person's real file. Use isolatedEnv(dataDir) from tests/support/app.ts.`);
}

type Fn = (...args: never[]) => unknown;
const guard = <T extends Record<string, unknown>>(mod: T, name: keyof T & string, op: string, targets: number[] = [0]) => {
  const original = mod[name] as unknown as Fn;
  (mod as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
    for (const i of targets) refuse(op, args[i] as fs.PathLike);
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  };
};

export function installRealHomeGuard(): void {
  if (process.env.ACC_TEST_ALLOW_REAL_HOME === '1') return;
  const sync = fs as unknown as Record<string, unknown>;
  for (const name of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'rmSync', 'unlinkSync', 'rmdirSync']) guard(sync, name, name.replace('Sync', ''));
  guard(sync, 'renameSync', 'rename into', [1]);
  guard(sync, 'copyFileSync', 'copy into', [1]);
  guard(sync, 'cpSync', 'copy into', [1]);
  const promises = fs.promises as unknown as Record<string, unknown>;
  for (const name of ['writeFile', 'appendFile', 'mkdir', 'rm', 'unlink', 'rmdir']) guard(promises, name, name);
  guard(promises, 'rename', 'rename into', [1]);
  guard(promises, 'copyFile', 'copy into', [1]);
  syncBuiltinESMExports();
}
