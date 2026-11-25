import { spawn } from 'node:child_process';
import path from 'node:path';

// Shows the file selected in the system's file manager. Nothing is opened with its default program: for a script or
// a shortcut that program would run it.
export function revealInFolder(file: string): void {
  const [command, args] = process.platform === 'win32' ? ['explorer.exe', [`/select,${file}`]]
    : process.platform === 'darwin' ? ['open', ['-R', file]]
    : ['xdg-open', [path.dirname(file)]];
  try { spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref(); } catch { /* nothing to show it with */ }
}
