import { SANDBOXED_SHELL_DENY } from './sandbox-shell.ts';

const SLASHES = /[\\/]+/g;
const ANY_SEP = /[\\/]/;
const ROOTED = /^([\\/]|[A-Za-z]:)/;

const slashed = (p: string) => p.replace(SLASHES, '/').replace(/\/$/, '');

// Grok's own rule syntax: Edit(glob) and Read(glob). A name with no slash matches anywhere; a folder covers all under it.
function glob(entry: string): string {
  const p = slashed(entry);
  if (!ANY_SEP.test(entry)) return `**/${p}`;
  return ROOTED.test(entry) ? `${p}/**` : `**/${p}/**`;
}

// Grok's sandbox uses Landlock or Seatbelt, so only Linux and macOS have one; devbox and read-only do not confine a shell enough to offer it.
const SANDBOXED_PROFILES = ['workspace', 'strict'];
export const grokShellAllowed = (profile: string, study: boolean | undefined, platform = process.platform): boolean => !study && SANDBOXED_PROFILES.includes(profile) && (platform === 'linux' || platform === 'darwin');

// What the person's allow rules cannot undo: deny beats allow in Grok.
export function grokDenyRules(protectedPaths: string[], dataDir: string, shell = false, writeOnly: string[] = []): string[] {
  return [
    ...protectedPaths.filter((e) => e && !e.startsWith('!')).map((e) => `Edit(${glob(e)})`),
    ...protectedPaths.filter((e) => e && !e.startsWith('!') && !writeOnly.includes(e)).map((e) => `Read(${glob(e)})`),
    `Edit(${glob(dataDir)})`,
    `Read(${glob(dataDir)})`,
    ...(shell ? SANDBOXED_SHELL_DENY.map((c) => `Bash(${c} *)`) : ['Bash']),
  ];
}
