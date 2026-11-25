import fs from 'node:fs';
import path from 'node:path';
import type { SetupRow } from '../../../../contracts/api.ts';
import { cliCommand } from '../../shared/cli-binary.ts';
import table from './locations.json' with { type: 'json' };

const FILES = table as Record<string, string[]>;
const AGENTS = new Set(['claude', 'codex']);

export interface Located { file: string; onPath: boolean }
type Run = (command: string, args: string[]) => Promise<{ found: boolean; code: number | null; out: string }>;

export function searchDirs(templates: string[], env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs = templates.map((t) => t.replace(/%([^%]+)%/g, (_, name: string) => env[name] ?? '\0')).filter((d) => d && !d.includes('\0'));
  return [...new Set(dirs)];
}

// A Store app alias (winget, pwsh from the Store) is a link that cannot be stat'ed as a file.
const exists = (file: string): boolean => {
  try { const s = fs.lstatSync(file); return s.isFile() || s.isSymbolicLink(); } catch { return false; }
};

export function locate(id: string, dirs: string[], pathVar = process.env.PATH ?? ''): Located | null {
  if (!Object.hasOwn(FILES, id)) return null;
  const onPath = new Set(pathVar.split(path.delimiter).filter(Boolean).map((d) => path.resolve(d).toLowerCase()));
  for (const dir of dirs) {
    for (const rel of FILES[id]) {
      const file = path.join(dir, rel);
      if (exists(file)) return { file, onPath: onPath.has(path.dirname(file).toLowerCase()) };
    }
  }
  return null;
}

// Agents count as missing only when no copy was found at all; any other row when it is not green.
const missing = (r: SetupRow) => !r.off && (AGENTS.has(r.id) ? r.state === 'fail' : r.state !== 'pass');

// A program installed where setup's checks do not look shows as Found and is never offered again. Only --version is run.
export async function foundElsewhere(rows: SetupRow[], dirs: string[], run: Run, signIn: (id: string, file: string) => string | null): Promise<SetupRow[]> {
  return Promise.all(rows.map(async (r) => {
    if (!missing(r)) return r;
    const at = locate(r.id, dirs);
    if (!at) return r;
    const { command, args } = cliCommand(at.file, ['--version']);
    const p = await run(command, args);
    if (!p.found || p.code !== 0) return r;
    const version = p.out.trim().split(/\r?\n/)[0] ?? '';
    const detail = `${version}, at ${at.file}${at.onPath ? '' : ' (not on PATH)'}`;
    return AGENTS.has(r.id)
      ? { ...r, state: 'warn' as const, detail: `${detail}; sign-in not checked`, install: null, download: null, signIn: signIn(r.id, at.file) }
      : { ...r, state: 'pass' as const, detail, install: null, hint: null };
  }));
}
