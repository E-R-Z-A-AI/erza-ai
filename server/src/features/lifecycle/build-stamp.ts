import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { PageBuild } from '../../../../contracts/api.ts';

const STAMP = 'build.json';

export function gitHead(root: string, git: string): string | null {
  try { return execFileSync(git, ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim() || null; } catch { return null; }
}

// Written by the page build, so the bridge can tell which commit the page it serves came from.
export function writeBuildStamp(outDir: string, root: string, git: string): void {
  fs.writeFileSync(path.join(outDir, STAMP), JSON.stringify({ commit: gitHead(root, git), builtAt: new Date().toISOString() } satisfies PageBuild, null, 2));
}

export function readBuildStamp(webDist: string): PageBuild | null {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(webDist, STAMP), 'utf8')) as Partial<PageBuild>;
    return typeof s.builtAt === 'string' ? { commit: typeof s.commit === 'string' ? s.commit : null, builtAt: s.builtAt } : null;
  } catch { return null; }
}
