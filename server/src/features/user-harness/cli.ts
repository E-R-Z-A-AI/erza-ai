import { execFile } from 'node:child_process';

export interface CliResult { found: boolean; code: number | null; out: string }
// cwd: the folder a local-scope command applies to; Claude Code keys a local server by the folder it was added from.
export type RunCli = (command: string, args: string[], cwd?: string) => Promise<CliResult>;

export const runCli = (timeoutMs: number): RunCli => (command, args, cwd) => new Promise((resolve) => {
  execFile(command, args, { timeout: timeoutMs, windowsHide: true, encoding: 'utf8', maxBuffer: 1 << 20, ...(cwd ? { cwd } : {}) }, (error, stdout, stderr) => {
    const out = `${stdout}${stderr}`.trim();
    if (!error) return resolve({ found: true, code: 0, out });
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'EACCES') return resolve({ found: false, code: null, out });
    resolve({ found: true, code: typeof code === 'number' ? code : null, out: out || error.message });
  });
});
