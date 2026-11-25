import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runnerHolds } from './lock.ts';

export interface Step { ok: boolean; message: string }

const previousOf = (live: string) => `${live}.previous`;
const backupOf = (state: string) => `${state}.backup`;
const ok = (message: string): Step => ({ ok: true, message });
const refused = (message: string): Step => ({ ok: false, message });

function run(folder: string, args: string[], env: NodeJS.ProcessEnv): { code: number | null; text: string } {
  const r = spawnSync(process.execPath, [path.join(folder, 'runner', 'standalone', 'main.ts'), ...args], { cwd: folder, env, encoding: 'utf8' });
  return { code: r.status, text: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function replace(from: string, to: string): void {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}

// Verify and run the offline retrieval cases of the new release first; only then back up the state and swap the folders.
export function upgrade(next: string, live: string, state: string, env: NodeJS.ProcessEnv): Step {
  if (path.resolve(next) === path.resolve(live)) return refused('The new release and the live folder are the same folder.');
  if (!fs.existsSync(live)) return refused(`There is no live release at ${live}.`);
  const liveEnv = path.join(live, '.env');
  if (fs.existsSync(liveEnv) && !fs.existsSync(path.join(next, '.env'))) fs.copyFileSync(liveEnv, path.join(next, '.env'));
  const verified = run(next, ['verify'], env);
  if (verified.code !== 0) return refused(`Not switched: the new release did not verify. ${verified.text}`);
  const evals = run(next, ['evals', '--offline'], { ...env, RUNNER_STATE_DIR: path.join(next, '.evals-state') });
  fs.rmSync(path.join(next, '.evals-state'), { recursive: true, force: true });
  if (evals.code !== 0) return refused(`Not switched: a retrieval case of the new release failed. ${evals.text}`);
  if (runnerHolds(state)) return refused('Not switched: a runner still uses the state folder. The checks passed; stop the runner and run the upgrade again.');
  if (fs.existsSync(state)) replace(state, backupOf(state));
  fs.rmSync(previousOf(live), { recursive: true, force: true });
  fs.renameSync(live, previousOf(live));
  try { fs.renameSync(next, live); } catch (e) { fs.renameSync(previousOf(live), live); return refused(`Not switched: ${(e as Error).message}`); }
  return ok(`Switched to the new release. The previous release is in ${previousOf(live)} and the state backup in ${backupOf(state)}. Start the runner and watch GET /readyz.`);
}

export function rollback(live: string, state: string): Step {
  if (!fs.existsSync(previousOf(live))) return refused(`There is no previous release at ${previousOf(live)}.`);
  if (runnerHolds(state)) return refused('A runner still uses the state folder; stop it first.');
  const failed = `${live}.failed`;
  fs.rmSync(failed, { recursive: true, force: true });
  if (fs.existsSync(live)) fs.renameSync(live, failed);
  fs.renameSync(previousOf(live), live);
  if (fs.existsSync(backupOf(state))) replace(backupOf(state), state);
  return ok(`Rolled back. The release that failed is in ${failed}; the state folder was restored from its backup.`);
}
