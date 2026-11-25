import fs from 'node:fs';
import path from 'node:path';
import type { RestartOutcome } from '../../contracts/api.ts';
import { restoreBackup } from '../../server/src/features/lifecycle/backup.ts';
import { readDataFormat } from '../../server/src/features/lifecycle/data-folder.ts';
import type { ApplyPlan } from './plan.ts';

// Each returns null when it went well, else what went wrong.
export interface ApplySteps {
  alive: (pid: number) => boolean;
  portFree: (port: number) => Promise<boolean>;
  install: (plan: ApplyPlan) => Promise<string | null>;
  check: (plan: ApplyPlan) => Promise<string | null>;
  launch: (exe: string) => number | null;
  answers: (port: number) => Promise<boolean>;
  kill: (pid: number) => void;
  say: (line: string) => void;
  // Written where the next app reads the outcome of the last update; a later line wins.
  record: (outcome: RestartOutcome) => void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(ok: () => boolean | Promise<boolean>, timeoutMs: number, pollMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (!(await ok())) {
    if (Date.now() > until) return false;
    await sleep(pollMs);
  }
  return true;
}

// A file still held by a process that is closing makes a move fail for a moment.
async function retry(work: () => void, pollMs: number, tries = 20): Promise<void> {
  for (let i = 1; ; i++) {
    try { work(); return; } catch (e) { if (i >= tries) throw e; await sleep(pollMs); }
  }
}

// start: the app to start once the outcome is written, so the version put back reads it at its first start.
export interface Applied { outcome: RestartOutcome; start: string | null }

// The old folder is kept aside until the new version answers; anything short of that puts it back.
export async function applyUpdate(p: ApplyPlan, s: ApplySteps): Promise<Applied> {
  const outcome = (ok: boolean, detail: string): RestartOutcome => ({ at: new Date().toISOString(), kind: 'update', ok, commit: null, detail });
  const exe = path.join(p.appDir, p.exe);
  if (!(await waitFor(() => !s.alive(p.waitPid), p.startTimeoutMs, p.pollMs)) || !(await waitFor(() => s.portFree(p.port), p.startTimeoutMs, p.pollMs))) {
    return { outcome: outcome(false, `The running ERZA did not close within ${Math.round(p.startTimeoutMs / 1000)}s, so nothing was installed.`), start: null };
  }
  const before = readDataFormat(p.dataDir);
  const previous = `${p.appDir}.previous`;
  fs.rmSync(previous, { recursive: true, force: true });
  // A process of the old app that is still closing holds its files for a moment; a copy is the last resort.
  try { await retry(() => fs.renameSync(p.appDir, previous), p.pollMs).catch(() => fs.cpSync(p.appDir, previous, { recursive: true })); } catch (e) {
    return { outcome: outcome(false, `The app folder could not be set aside (${(e as Error).message}), so nothing was installed.`), start: exe };
  }
  s.say(`kept the version before in ${previous}; installing ${p.version}`);

  let pid: number | null = null;
  const start = async (): Promise<string | null> => {
    // The new version reads this at its start; if it then fails, the outcome written after it says so to the version put back.
    s.record(outcome(true, `ERZA ${p.version} is installed and passed its start check.`));
    pid = s.launch(exe);
    if (pid === null) return `ERZA ${p.version} could not be started.`;
    return await waitFor(() => s.answers(p.port), p.startTimeoutMs, p.pollMs) ? null : `ERZA ${p.version} did not answer on port ${p.port} within ${Math.round(p.startTimeoutMs / 1000)}s.`;
  };
  const problem = (await s.install(p)) ?? (await s.check(p)) ?? (await start());
  if (!problem) {
    fs.rmSync(previous, { recursive: true, force: true });
    fs.rmSync(p.installer, { force: true });
    return { outcome: outcome(true, `ERZA ${p.version} is installed and answers on port ${p.port}.`), start: null };
  }

  s.say(`${problem} Putting the version before back.`);
  if (pid !== null) s.kill(pid);
  await retry(() => fs.rmSync(p.appDir, { recursive: true, force: true }), p.pollMs);
  await retry(() => fs.renameSync(previous, p.appDir), p.pollMs);
  // An older ERZA refuses data a newer one stamped, so that data goes back to the copy taken before the update.
  const restored = readDataFormat(p.dataDir) !== before;
  if (restored) restoreBackup({ dataDir: p.dataDir, backupDir: p.backupDir }, p.backup);
  return { outcome: outcome(false, `${problem} The version before was put back${restored ? ', with the data backed up before the update' : ''}.`), start: exe };
}
