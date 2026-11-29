import { spawn, type ChildProcess } from 'node:child_process';
import type { ManagedServiceSpec } from '../../shared/config.ts';
import { killTree } from '../../shared/process.ts';

export interface SupervisorTiming { startTimeoutMs: number; pollMs: number; backoffMs: number; backoffMaxMs: number; restartLimit: number; minUptimeMs: number }
const STDERR_LINES = 5;
const LINE_BREAK = /\r?\n/;
export type ServiceState = 'external' | 'starting' | 'up' | 'slow' | 'restarting' | 'gave-up' | 'stopped';

// Any HTTP answer below 500 counts as up: a model server still loading may answer 503 and is not ready yet.
export async function answers(url: string, timeoutMs: number): Promise<boolean> {
  try { return (await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })).status < 500; } catch { return false; }
}

interface Running { spec: ManagedServiceSpec; state: ServiceState; child: ChildProcess | null; failures: number; timer: NodeJS.Timeout | null; startedAt: number; stderr: string[] }

// Starts the local services ERZA depends on, unless one already answers; restarts a crashed one with a growing,
// capped delay, gives up after restartLimit crashes in a row, and stops only what it started.
export class Supervisor {
  private readonly services: Running[];
  private readonly timing: SupervisorTiming;
  private readonly log: (line: string) => void;
  private readonly healthy: (url: string) => Promise<boolean>;
  private stopping = false;

  constructor(specs: ManagedServiceSpec[], timing: SupervisorTiming, log: (line: string) => void, healthy = (url: string) => answers(url, timing.pollMs * 4)) {
    this.services = specs.map((spec) => ({ spec, state: 'stopped', child: null, failures: 0, timer: null, startedAt: 0, stderr: [] }));
    this.timing = timing;
    this.log = log;
    this.healthy = healthy;
  }

  states(): { name: string; state: ServiceState }[] { return this.services.map((s) => ({ name: s.spec.name, state: s.state })); }

  async start(): Promise<void> {
    await Promise.all(this.services.map(async (s) => {
      if (await this.healthy(s.spec.healthUrl)) { s.state = 'external'; this.log(`${s.spec.name} is already running at ${s.spec.healthUrl}; ERZA leaves it alone.`); return; }
      this.launch(s);
      await this.waitUp(s);
    }));
  }

  // Graceful and forced alike: a managed service holds no state ERZA could lose.
  stop(): void {
    this.stopping = true;
    for (const s of this.services) {
      if (s.timer) clearTimeout(s.timer);
      if (s.child?.pid && s.child.exitCode === null) killTree(s.child.pid);
      if (s.state !== 'external') s.state = 'stopped';
    }
  }

  private launch(s: Running): void {
    s.state = s.failures ? 'restarting' : 'starting';
    let child: ChildProcess;
    try {
      child = spawn(s.spec.command, s.spec.args, { cwd: s.spec.cwd ?? undefined, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    } catch (error) {
      s.child = null;
      s.state = 'gave-up';
      this.log(`${s.spec.name} could not be started: ${(error as Error).message}. Check ACC_SERVICE_${s.spec.name.toUpperCase()}_CMD.`);
      return;
    }
    s.child = child;
    s.startedAt = Date.now();
    s.stderr = [];
    child.stderr?.on('data', (chunk: Buffer) => { s.stderr = [...s.stderr, ...chunk.toString('utf8').split(LINE_BREAK).filter(Boolean)].slice(-STDERR_LINES); });
    child.on('error', (error) => this.log(`${s.spec.name} could not be started: ${error.message}. Check ACC_SERVICE_${s.spec.name.toUpperCase()}_CMD.`));
    child.on('exit', (code) => {
      if (this.stopping || s.child !== child) return;
      s.child = null;
      if (Date.now() - s.startedAt >= this.timing.minUptimeMs) s.failures = 0;
      s.failures++;
      if (s.stderr.length) this.log(`${s.spec.name} said before it exited: ${s.stderr.join(' | ')}`);
      if (s.failures > this.timing.restartLimit) { s.state = 'gave-up'; this.log(`${s.spec.name} stopped ${s.failures} times in a row (last exit ${code}); not restarting it. Run npm run erza -- doctor.`); return; }
      const delay = Math.min(this.timing.backoffMs * 2 ** (s.failures - 1), this.timing.backoffMaxMs);
      s.state = 'restarting';
      this.log(`${s.spec.name} exited (${code}); restarting in ${Math.round(delay / 1000)}s.`);
      s.timer = setTimeout(() => { s.timer = null; if (!this.stopping) { this.launch(s); void this.waitUp(s); } }, delay);
    });
  }

  private async waitUp(s: Running): Promise<void> {
    const child = s.child;
    const until = Date.now() + this.timing.startTimeoutMs;
    while (!this.stopping && s.child === child && child && Date.now() < until) {
      if (await this.healthy(s.spec.healthUrl)) {
        s.state = 'up';
        this.log(`${s.spec.name} is up at ${s.spec.healthUrl}.`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, this.timing.pollMs));
    }
    if (!this.stopping && s.child === child && child) { s.state = 'slow'; this.log(`${s.spec.name} did not answer at ${s.spec.healthUrl} within ${Math.round(this.timing.startTimeoutMs / 1000)}s; ERZA keeps it running and starts anyway.`); }
  }
}
