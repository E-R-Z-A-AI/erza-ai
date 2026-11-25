import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';

export const READ_LIMIT = "This step may read folders inside this project or ones you added. Never: your home folder, sign-in and key folders, browser profiles, ERZA's own folder.";

const same = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
const within = (root: string, p: string) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
// \\host\share, //host/share, \\?\ and \\.\ start with two separators.
const remoteOrDevice = (p: string) => /^[\\/]{2}/.test(p);

function denied(config: Config, at: string): string | null {
  const home = same(real(config.codeReadHome));
  const touches = (d: string) => within(d, at) || within(at, d);
  if (touches(same(real(config.dataDir)))) return "reaches ERZA's data folder, which holds its keys and token";
  if (at === same(path.parse(at).root) || within(at, home)) return 'is, or contains, your home folder or a drive root, which hold your keys and sign-ins';
  if (within(home, at) && path.relative(home, at).split(path.sep)[0]!.startsWith('.')) return 'lies in a hidden folder of your home folder, where sign-ins and keys are kept';
  const users = path.dirname(home);
  if (users !== same(path.parse(users).root) && within(users, at) && !within(home, at)) return "lies in another user's home folder";
  if (config.codeReadDeny.some((d) => touches(same(real(d))))) return 'is, contains or lies inside a folder of keys, credentials or browser data, or a system folder (see ACC_CODE_READ_DENY)';
  return null;
}

// allowed: the run's project folder and ACC_CODE_READ_ALLOW; null checks only what is never granted (no project known yet).
// What passes is the resolved path, so the folder mounted is the one checked.
export function checkReadPaths(config: Config, paths: readonly string[], allowed: readonly string[] | null): { refusal: string } | { resolved: string[] } {
  const refuse = (p: string, why: string) => ({ refusal: `Read path ${p} ${why}. ${READ_LIMIT}` });
  const resolved: string[] = [];
  for (const p of paths) {
    if (remoteOrDevice(p)) return refuse(p, 'is a network share or device path');
    if (!path.isAbsolute(p)) return refuse(p, 'must be absolute');
    let full: string;
    try { full = fs.realpathSync.native(path.resolve(p)); } catch { return refuse(p, 'does not exist'); }
    if (remoteOrDevice(full)) return refuse(p, 'leads to a network share or device path');
    const at = same(full);
    const why = denied(config, at);
    if (why) return refuse(p, why);
    if (allowed && !allowed.some((a) => within(same(real(a)), at))) return refuse(p, 'is outside this project and the folders added in ACC_CODE_READ_ALLOW');
    resolved.push(full);
  }
  return { resolved };
}

export const codeReadAllowed = (config: Config, projectRoot: string | null): string[] => [...(projectRoot ? [projectRoot] : []), ...config.codeReadAllow];
