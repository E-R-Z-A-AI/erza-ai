// Started detached by the bridge just before it stops: waits for the port, starts the bridge again from the same
// folder with the same environment, and writes the outcome to the update log. Imports nothing that loads settings.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import type { RestartOutcome, UpdateKind } from '../../../../contracts/api.ts';
import { gitHead } from './build-stamp.ts';
import { logLine, RESULT_MARK } from './update-log.ts';

export { logLine, RESULT_MARK };

export interface HelperPlan {
  kind: UpdateKind; host: string; port: number; root: string; main: string; execArgv: string[];
  log: string; output: string; timeoutMs: number; pollMs: number; git: string;
}

export const RESTARTED_ENV = 'ERZA_RESTARTED_AS';

const portFree = (host: string, port: number) => new Promise<boolean>((resolve) => {
  const server = net.createServer();
  server.once('error', () => resolve(false));
  server.listen(port, host, () => server.close(() => resolve(true)));
});

const answers = async (url: string, timeoutMs: number) => {
  try { await fetch(url, { signal: AbortSignal.timeout(timeoutMs) }); return true; } catch { return false; }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function restart(p: HelperPlan): Promise<RestartOutcome> {
  const done = (ok: boolean, detail: string): RestartOutcome => ({ at: new Date().toISOString(), kind: p.kind, ok, commit: gitHead(p.root, p.git), detail });
  const byHand = `Start it by hand: npm start in ${p.root}.`;
  const until = Date.now() + p.timeoutMs;
  while (!(await portFree(p.host, p.port))) {
    if (Date.now() > until) return done(false, `The old ERZA still holds port ${p.port} after ${Math.round(p.timeoutMs / 1000)}s. Stop it with npm run erza -- stop. ${byHand}`);
    await sleep(p.pollMs);
  }
  logLine(p.log, `[${p.kind}] port ${p.port} is free; starting ERZA from ${p.root}. Its output goes to ${p.output}.`);
  const out = fs.openSync(p.output, 'a');
  const child = spawn(process.execPath, [...p.execArgv, p.main], {
    cwd: p.root, env: { ...process.env, [RESTARTED_ENV]: p.kind, ACC_NO_OPEN: '1' },
    detached: true, stdio: ['ignore', out, out], windowsHide: true,
  });
  let exit: number | null | undefined;
  child.on('exit', (code) => { exit = code; });
  child.on('error', (e) => { exit = -1; logLine(p.log, `[${p.kind}] could not start node: ${e.message}`); });
  child.unref();
  const url = `http://${p.host === '0.0.0.0' || p.host === '::' ? '127.0.0.1' : p.host.includes(':') ? `[${p.host}]` : p.host}:${p.port}/`;
  while (Date.now() < until) {
    if (await answers(url, p.pollMs * 2)) {
      return exit === undefined ? done(true, `ERZA answers at ${url} again (process ${child.pid}).`)
        : done(true, `Another ERZA answers at ${url} (autostart may have started it); the one started here exited.`);
    }
    if (exit !== undefined) return done(false, `ERZA exited with code ${exit} while starting. Its output is in ${p.output}. ${byHand}`);
    await sleep(p.pollMs);
  }
  return done(false, `ERZA did not answer at ${url} within ${Math.round(p.timeoutMs / 1000)}s; it may still be starting. Its output is in ${p.output}. ${byHand}`);
}

if (import.meta.main) {
  const plan = JSON.parse(process.argv[2] ?? '{}') as HelperPlan;
  const outcome = await restart(plan).catch((e: Error): RestartOutcome => ({ at: new Date().toISOString(), kind: plan.kind, ok: false, commit: null, detail: `The restart helper failed: ${e.message}` }));
  logLine(plan.log, `[${plan.kind}] ${outcome.ok ? 'done' : 'FAILED'}: ${outcome.detail}`);
  logLine(plan.log, `${RESULT_MARK}${JSON.stringify(outcome)}`);
  process.exit(0);
}
