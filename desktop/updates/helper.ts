// Started detached by the app just before it quits, on a copy of node.exe outside the app folder:
// node update-helper.js <plan.json>. Installs, checks, starts the new version, or puts the old one back.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { logLine, RESULT_MARK } from '../../server/src/features/lifecycle/update-log.ts';
import { portFree } from '../bridge.ts';
import { applyUpdate, type Applied, type ApplySteps } from './apply.ts';
import type { ApplyPlan } from './plan.ts';

const LOOPBACK = '127.0.0.1';

function exitCode(file: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs: number; verbatim?: boolean }): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd: options.cwd, env: options.env, windowsHide: true, stdio: 'ignore', windowsVerbatimArguments: options.verbatim });
    const timer = setTimeout(() => { child.kill(); resolve(null); }, options.timeoutMs);
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('exit', (code) => { clearTimeout(timer); resolve(code); });
  });
}

function steps(plan: ApplyPlan): ApplySteps {
  const say = (line: string) => logLine(plan.log, `[update] ${line}`);
  return {
    say,
    record: (outcome) => logLine(plan.log, `${RESULT_MARK}${JSON.stringify(outcome)}`),
    alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } },
    portFree: (port) => portFree(LOOPBACK, port),
    // NSIS reads /D= unquoted and last, so the line is passed as written.
    install: async (p) => {
      const code = await exitCode(p.installer, ['/S', '--updated', `/D=${p.appDir}`], { timeoutMs: p.installTimeoutMs, verbatim: true });
      return code === 0 ? null : `The installer of ERZA ${p.version} ${code === null ? 'did not finish' : `stopped with code ${code}`}.`;
    },
    check: async (p) => {
      const app = path.join(p.appDir, 'resources', 'app');
      const code = await exitCode(path.join(p.appDir, 'resources', 'node', 'node.exe'), [path.join(app, 'server', 'src', 'main.ts'), '--check'], { cwd: app, env: { ...process.env, ACC_ENV_FILE: p.envFile }, timeoutMs: p.checkTimeoutMs });
      return code === 0 ? null : `ERZA ${p.version} failed its start check (${code === null ? 'it did not finish' : `exit ${code}`}).`;
    },
    launch: (exe) => {
      if (!fs.existsSync(exe)) return null;
      const child = spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' });
      child.on('error', (e) => say(`could not start ${exe}: ${e.message}`));
      child.unref();
      return child.pid ?? null;
    },
    answers: async (port) => { try { await fetch(`http://${LOOPBACK}:${port}/`, { signal: AbortSignal.timeout(plan.pollMs * 4) }); return true; } catch { return false; } },
    kill: (pid) => { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }); },
  };
}

const plan = JSON.parse(fs.readFileSync(process.argv[2] ?? '', 'utf8')) as ApplyPlan;
const run = steps(plan);
const { outcome, start } = await applyUpdate(plan, run).catch((e: Error): Applied => ({ outcome: { at: new Date().toISOString(), kind: 'update', ok: false, commit: null, detail: `The update helper failed: ${e.message}` }, start: null }));
logLine(plan.log, `[update] ${outcome.ok ? 'done' : 'FAILED'}: ${outcome.detail}`);
run.record(outcome);
if (start) run.launch(start);
process.exit(0);
