import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// The Store's PowerShell 7 and app aliases cannot start from inside a container.
export const STORE_APPS = /\\WindowsApps(\\|$)/i;
// A launcher folder runs files from the install around it (Git's cmd, Python's Scripts).
const LAUNCHER_DIRS = new Set(['bin', 'cmd', 'scripts']);
const PYTHON_KEYS = ['HKCU\\Software\\Python', 'HKLM\\Software\\Python'];

const envValue = (env: Record<string, string | undefined>, name: string) => env[Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase()) ?? name];
const norm = (p: string) => path.resolve(p).replace(/\\/g, '/').toLowerCase().replace(/\/$/, '');

// The file that proves a folder holds the tool; a planted script of another kind grants nothing.
const EXECUTABLES: Record<string, string> = { npm: 'npm.cmd', npx: 'npx.cmd' };
const executable = (tool: string) => EXECUTABLES[tool.toLowerCase()] ?? `${tool}.exe`;
// Browser profiles hold sign-in cookies; a folder around one is never granted.
const BROWSER_PROFILES: [string, string][] = [['LOCALAPPDATA', 'Google/Chrome/User Data'], ['LOCALAPPDATA', 'Microsoft/Edge/User Data'], ['APPDATA', 'Mozilla/Firefox/Profiles'], ['LOCALAPPDATA', 'Mozilla/Firefox/Profiles']];

// Folders that hold the person's own files or sign-ins: granting one of them, or a folder above, would open them.
function personalFolders(env: Record<string, string | undefined>, home: string): string[] {
  const appData = envValue(env, 'APPDATA') ?? path.join(home, 'AppData', 'Roaming');
  const localAppData = envValue(env, 'LOCALAPPDATA') ?? path.join(home, 'AppData', 'Local');
  const named = { APPDATA: appData, LOCALAPPDATA: localAppData };
  const oneDrive = ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'].flatMap((k) => envValue(env, k) ?? []);
  return [home, appData, localAppData, ...['Documents', 'Desktop', 'Downloads', 'OneDrive'].map((f) => path.join(home, f)), ...oneDrive, ...BROWSER_PROFILES.map(([base, sub]) => path.join(named[base as keyof typeof named], sub))];
}

// A drive root, or a personal folder or a folder above one, would open the person's files, not a toolchain.
function tooWide(dir: string, personal: string[]): boolean {
  const d = norm(dir);
  return d === norm(path.parse(path.resolve(dir)).root) || personal.some((p) => norm(p) === d || norm(p).startsWith(`${d}/`));
}

// Install folders of the named tools as the session's PATH finds them, plus registered Python installs that hold python.exe. A folder
// whose ACL has no ALL APPLICATION PACKAGES entry (C:\Program Files\nodejs, C:\Python3xx) is unreadable in the container unless granted by name.
export function toolchainReadPaths(input: { env: Record<string, string | undefined>; tools: string[]; home: string; registered?: string[]; exists?: (p: string) => boolean }): string[] {
  const exists = input.exists ?? fs.existsSync;
  const dirs = (envValue(input.env, 'PATH') ?? '').split(path.delimiter).filter((d) => d && path.isAbsolute(d) && !STORE_APPS.test(d));
  const found = dirs.filter((dir) => input.tools.some((tool) => exists(path.join(dir, executable(tool)))));
  const roots = found.map((dir) => (LAUNCHER_DIRS.has(path.basename(dir).toLowerCase()) ? path.dirname(dir) : dir));
  const personal = personalFolders(input.env, input.home);
  const all = [...roots, ...(input.registered ?? []).filter((p) => exists(path.join(p, 'python.exe')))].filter((p) => !tooWide(p, personal));
  return all.filter((p, i) => all.findIndex((q) => norm(q) === norm(p)) === i);
}

// `reg query <key> /s /ve` prints each key, then its default value; an InstallPath key's value is an install folder.
export function parseInstallPaths(output: string): string[] {
  const out: string[] = [];
  let key = '';
  for (const line of output.split(/\r?\n/)) {
    if (/^HKEY_/i.test(line)) key = line.trim();
    else if (/\\InstallPath$/i.test(key)) { const m = /^\s+\(Default\)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/.exec(line); if (m) out.push(m[1]!.replace(/[\\/]+$/, '')); }
  }
  return out;
}

// The Python installs the py launcher knows (PEP 514), which need not be on PATH.
export async function registeredPythons(timeoutMs: number, platform: NodeJS.Platform = process.platform): Promise<string[]> {
  if (platform !== 'win32') return [];
  const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const query = (key: string) => new Promise<string>((resolve) => execFile(reg, ['query', key, '/s', '/ve'], { timeout: timeoutMs, windowsHide: true }, (_e, stdout) => resolve(stdout ?? '')));
  return (await Promise.all(PYTHON_KEYS.map(query))).flatMap(parseInstallPaths);
}
