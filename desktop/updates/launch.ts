import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HELPER_FILE, PLAN_FILE, type ApplyPlan } from './plan.ts';

// The installer replaces the app folder, node.exe included, so the helper runs on copies kept in the data folder.
export function startHelper(plan: ApplyPlan, from: { node: string; helper: string }, runDir: string, env: NodeJS.ProcessEnv): void {
  fs.rmSync(runDir, { recursive: true, force: true });
  fs.mkdirSync(runDir, { recursive: true });
  const node = path.join(runDir, 'node.exe');
  fs.copyFileSync(from.node, node);
  fs.copyFileSync(from.helper, path.join(runDir, HELPER_FILE));
  fs.writeFileSync(path.join(runDir, PLAN_FILE), JSON.stringify(plan, null, 2));
  const child = spawn(node, [path.join(runDir, HELPER_FILE), path.join(runDir, PLAN_FILE)], { cwd: runDir, env, detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
}
