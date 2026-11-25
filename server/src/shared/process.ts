import { execFile, spawn, spawnSync } from 'node:child_process';
import { loadConfig } from './config.ts';
import { countPerf } from './perf-counters.ts';

export type ProcessOutcome = 'exited' | 'timeout' | 'cancelled' | 'not-found' | 'spawn-error';

export interface ProcessResult {
  outcome: ProcessOutcome;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  truncated: boolean;
  error?: string;
}

export interface RunOptions {
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal;
  outputLimitChars: number;
  env?: NodeJS.ProcessEnv;
  // How long the output pipes may stay open after the process has gone: a grandchild that inherited them can hold them open.
  pipeGraceMs?: number;
}


// The environment is read once: a full configuration load per spawned process was a measurable share of git reads.
let grace: number | undefined;
const defaultGrace = () => (grace ??= loadConfig().pipeGraceMs);

// Arguments go straight to the executable with no shell, so nothing in them is interpreted.
export function runProcess(command: string, args: string[], options: RunOptions): Promise<ProcessResult> {
  const started = Date.now();
  countPerf('process-spawn');
  const pipeGraceMs = options.pipeGraceMs ?? defaultGrace();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let settled = false;
    let outcome: ProcessOutcome = 'exited';
    let exitCode: number | null = null;
    let exited = false;
    let grace: NodeJS.Timeout | undefined;

    const append = (current: string, chunk: string): string => {
      if (current.length >= options.outputLimitChars) { truncated = true; return current; }
      const room = options.outputLimitChars - current.length;
      if (chunk.length > room) truncated = true;
      return current + chunk.slice(0, room);
    };

    let child: ReturnType<typeof spawn>;
    try {
      // ERZA's reads (git status after every turn) must not take index.lock, or the person's own commit fails meanwhile.
      child = spawn(command, args, { cwd: options.cwd, env: { ...(options.env ?? process.env), GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    } catch (error) {
      resolve({ outcome: 'spawn-error', exitCode: null, stdout, stderr, durationMs: 0, truncated, error: String(error) });
      return;
    }

    const finish = (result: Omit<ProcessResult, 'durationMs' | 'stdout' | 'stderr' | 'truncated'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      options.signal?.removeEventListener('abort', onAbort);
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve({ ...result, stdout, stderr, truncated, durationMs: Date.now() - started });
    };

    // The whole tree: a workflow run starts its own pwsh and, for verify, the project's build commands.
    const kill = (why: ProcessOutcome) => {
      if (exited || settled) return;
      outcome = why;
      if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else if (child.pid) {
        try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
        setTimeout(() => { if (!exited) { try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); } } }, pipeGraceMs).unref();
      }
    };
    const timer = setTimeout(() => kill('timeout'), options.timeoutMs);
    const onAbort = () => kill('cancelled');
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => { stdout = append(stdout, chunk); });
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr = append(stderr, chunk); });
    child.on('error', (error: NodeJS.ErrnoException) => {
      finish({ outcome: error.code === 'ENOENT' ? 'not-found' : 'spawn-error', exitCode: null, error: error.message });
    });
    child.on('exit', (code) => {
      exited = true;
      exitCode = code;
      grace = setTimeout(() => finish({ outcome, exitCode }), pipeGraceMs);
    });
    child.on('close', (code) => finish({ outcome, exitCode: code ?? exitCode }));
  });
}

const processTable = (timeoutMs: number): Promise<[number, number][]> => new Promise((resolve) => {
  const [command, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }']]
    : ['ps', ['-A', '-o', 'pid=,ppid=']];
  execFile(command, args as string[], { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
    if (error) return resolve([]);
    resolve(stdout.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((p): p is [number, number] => p.length === 2 && p.every(Number.isInteger)));
  });
});

// Every process started under root, from one process-table read. On Windows a child outlives its parent and is
// then no longer found under it, so list while root is alive; the ids stay valid for killProcesses afterwards.
export async function listDescendants(root: number, timeoutMs: number): Promise<number[]> {
  const table = await processTable(timeoutMs);
  const children = new Map<number, number[]>();
  for (const [pid, ppid] of table) if (pid !== ppid) children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  const found: number[] = [];
  for (let queue = [...(children.get(root) ?? [])]; queue.length;) {
    const pid = queue.shift()!;
    if (found.includes(pid)) continue;
    found.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return found;
}

// One asynchronous call for all of them: a runtime can have dozens of children, and the event loop keeps the cancel timer.
export async function killProcesses(pids: number[], timeoutMs: number): Promise<void> {
  if (!pids.length) return;
  if (process.platform === 'win32') await new Promise((resolve) => execFile('taskkill', ['/F', ...pids.flatMap((pid) => ['/pid', String(pid)])], { timeout: timeoutMs, windowsHide: true }, resolve));
  else for (const pid of pids) try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
}

// Synchronous, so it also runs from an exit handler: on Windows a child's own children outlive it otherwise.
export function killTree(pid: number): void {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ } }
}
