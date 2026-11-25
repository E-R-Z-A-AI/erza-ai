// What the shell hands the update helper, which runs on its own copy of node.exe outside the app folder it replaces.
export interface ApplyPlan {
  waitPid: number;
  installer: string;
  version: string;
  appDir: string;
  exe: string;
  dataDir: string;
  backupDir: string;
  // The backup the server took before the update; put back only when the new version changed the data format.
  backup: string;
  envFile: string;
  port: number;
  log: string;
  installTimeoutMs: number;
  checkTimeoutMs: number;
  startTimeoutMs: number;
  pollMs: number;
}

export const PLAN_FILE = 'plan.json';
export const HELPER_FILE = 'update-helper.js';
