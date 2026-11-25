import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

export function ownerOnlyCommand(file: string, platform: NodeJS.Platform = process.platform, user: string = os.userInfo().username): [string, string[]] {
  return platform === 'win32' ? ['icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`]] : ['chmod', ['600', file]];
}

export function restrictToOwner(file: string): string | null {
  if (process.platform !== 'win32') { fs.chmodSync(file, 0o600); return null; }
  const [command, args] = ownerOnlyCommand(file);
  try { execFileSync(command, args, { stdio: 'ignore', windowsHide: true }); return null; } catch (error) { return `The token file ${file} could not be restricted to your account: ${(error as Error).message}`; }
}
