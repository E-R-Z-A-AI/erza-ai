import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

// The installed app keeps it in the data folder, since an update replaces the app's own folder.
export const ENV_FILE = process.env.ACC_ENV_FILE || path.resolve(import.meta.dirname, '../../../.env');

// The environment ERZA was started with, before .env and saved settings: a restarted ERZA starts from it and reads both again.
export const STARTUP_ENV: NodeJS.ProcessEnv = { ...process.env };

// A variable already set in the real environment wins over the file; returns the names the file supplied.
export function loadEnvFile(file: string, env: NodeJS.ProcessEnv = process.env): string[] {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const applied: string[] = [];
  for (const [name, value] of Object.entries(parseEnv(text))) {
    if (env[name] !== undefined) continue;
    env[name] = value;
    applied.push(name);
  }
  return applied;
}
