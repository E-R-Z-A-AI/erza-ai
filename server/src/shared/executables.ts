import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// A Microsoft Store app's alias (pwsh installed from the Store) cannot be stat'ed, yet it starts.
const isAppAlias = (file: string): boolean => {
  try { return process.platform === 'win32' && fs.lstatSync(file).isSymbolicLink(); } catch { return false; }
};

// A found program is trusted while it is still there; a missing one while no PATH folder changed (an install adds to one).
const looked = new Map<string, { found: string | null; dirs: string }>();
const dirTimes = (dirs: string[]) => dirs.map((d) => { try { return fs.statSync(d).mtimeMs; } catch { return 0; } }).join('|');

export function findOnPath(name: string): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const key = `${name}\0${process.env.PATH ?? ''}\0${process.env.PATHEXT ?? ''}`;
  const held = looked.get(key);
  if (held?.found) { try { if (fs.statSync(held.found).isFile() || isAppAlias(held.found)) return held.found; } catch { if (isAppAlias(held.found)) return held.found; } }
  else if (held && held.dirs === dirTimes(dirs)) return null;
  const found = search(name, dirs);
  looked.set(key, { found, dirs: found ? '' : dirTimes(dirs) });
  return found;
}

function search(name: string, dirs: string[]): string | null {
  // .cmd and .bat need a shell to start; the SDKs spawn without one.
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE').split(';').filter((e) => e && !/^\.(cmd|bat)$/i.test(e)) : [''];
  for (const dir of dirs) {
    // On Windows an extensionless match is a shell shim (npm puts one in node_modules/.bin) that cannot be spawned.
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext.toLowerCase());
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (process.platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        if (isAppAlias(candidate)) return candidate;
      }
    }
  }
  return null;
}

// An executable path for an SDK: the configured one, else the one a terminal would run. null means "use the SDK's own".
export function resolveExecutable(configured: string | null, name: string): string | null {
  return configured || findOnPath(name);
}

const ENV_KEYS = [String.raw`HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment`, String.raw`HKCU\Environment`];

// The machine's and the user's saved Path values, as `reg query` prints them.
export function registryPaths(timeoutMs: number): string[] {
  return ENV_KEYS.flatMap((key) => {
    const r = spawnSync('reg', ['query', key, '/v', 'Path'], { encoding: 'utf8', windowsHide: true, timeout: timeoutMs });
    const m = /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(r.stdout ?? '');
    return m ? [m[1].trim()] : [];
  });
}

// A program installed while ERZA runs lands in a Path folder this process never saw; adds those folders, keeps the order it had.
export function refreshPath(read: () => string[], env: NodeJS.ProcessEnv = process.env): string[] {
  const expand = (s: string) => s.replace(/%([^%]+)%/g, (whole, name: string) => env[name] ?? whole);
  const have = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const seen = new Set(have.map((d) => d.toLowerCase()));
  const added: string[] = [];
  for (const dir of read().flatMap((v) => expand(v).split(';')).map((d) => d.trim()).filter(Boolean)) {
    if (seen.has(dir.toLowerCase())) continue;
    seen.add(dir.toLowerCase());
    added.push(dir);
  }
  if (added.length) env.PATH = [...have, ...added].join(path.delimiter);
  return added;
}
