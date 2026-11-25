import { spawn } from 'node:child_process';

// Quoted for cmd.exe; a part it would expand or end early (", %, a line break) is refused rather than escaped.
export function commandLine(parts: string[]): string {
  return parts.map((p) => {
    if (!p || /["%\r\n\0]/.test(p)) throw new Error(`This cannot be run safely in a terminal: ${p}`);
    return /[\s&|<>^()]/.test(p) ? `"${p}"` : p;
  }).join(' ');
}

// A visible window that stays open, so winget's own text, licence question and progress are the person's to read.
export function openTerminal(line: string): void {
  if (process.platform !== 'win32') throw new Error('Setup opens a terminal only on Windows.');
  spawn('cmd.exe', ['/d', '/v:off', '/s', '/k', `"${line}"`], { detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true }).unref();
}
