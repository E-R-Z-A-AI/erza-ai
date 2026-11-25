import fs from 'node:fs';
import path from 'node:path';
import { MODEL_CATEGORIES, type SettingPlain } from '../../../contracts/api.ts';
import { configKeys, dataDirOf, loadConfig, type ConfigKey } from './config.ts';
import table from './config-keys.json' with { type: 'json' };

// Kept in the data folder through Store by the settings feature; read here, before any config exists.
export const SETTINGS_FILE = 'settings.json';
export interface SavedSettings { values: Record<string, string> }

// One row of config-keys.json: the description the docs show, and how the Settings screen may treat the key.
export interface KeyRule { text: string; default?: string; atStart?: boolean; locked?: string; risky?: string; riskyWhen?: string[]; hidden?: string; settable?: boolean; free?: boolean; internal?: boolean; plain?: SettingPlain & { options?: Record<string, string> } }

const TABLE = table as Record<string, string | KeyRule>;
const MODEL_KEY = new RegExp(`^ACC_MODEL_(${MODEL_CATEGORIES.map((c) => c.toUpperCase()).join('|')})_`);

export function ruleFor(key: string): KeyRule {
  const row = TABLE[key] ?? TABLE[key.replace(MODEL_KEY, 'ACC_MODEL_<CATEGORY>_')] ?? TABLE[key.replace(/^ACC_SERVICE_[A-Z0-9_]+?_(CMD|ARGS|CWD|HEALTH_URL)$/, 'ACC_SERVICE_<NAME>_$1')];
  return typeof row === 'string' ? { text: row } : row ?? { text: '' };
}

// Free text names programs, paths and prompts, so only typed values the parser checks are changed from the app; a free-marked key is plain words that run nothing.
export const settable = (key: ConfigKey, rule: KeyRule = ruleFor(key.name)): boolean => !rule.locked && (key.kind !== 'text' || rule.settable === true);

export function readSaved(dataDir: string): Record<string, string> {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, SETTINGS_FILE), 'utf8')) as Partial<SavedSettings>;
    return Object.fromEntries(Object.entries(raw.values ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch { return {}; }
}

// Saved values win over the environment. One that is no longer settable, or that the parser now refuses, is skipped, so a
// value saved by an older version can never stop ERZA from starting.
export function applySaved(env: NodeJS.ProcessEnv): string[] {
  const saved = readSaved(dataDirOf(env));
  if (!Object.keys(saved).length) return [];
  let keys: Map<string, ConfigKey>;
  // A bad environment is reported by the start itself, in its own words.
  try { keys = new Map(configKeys(env).map((k) => [k.name, k])); } catch { return []; }
  const skipped: string[] = [];
  for (const [name, value] of Object.entries(saved)) {
    const key = keys.get(name);
    try {
      if (!key || !settable(key)) throw new Error('not settable');
      loadConfig({ ...env, [name]: value });
      env[name] = value;
    } catch { skipped.push(name); }
  }
  return skipped;
}
