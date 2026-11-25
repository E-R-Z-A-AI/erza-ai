import type { EffortProfile, SettingKind } from '../../../../contracts/api.ts';

// What a key holds, as the parsers below read it; a key no parser notes is free text.
export interface ConfigKey { name: string; kind: SettingKind; fallback: string | null; options: string[] }
type Noted = Omit<ConfigKey, 'name'>;
let noting: Map<string, Noted> | null = null;
export const note = (name: string, kind: Noted['kind'], fallback: string | number | boolean | null, options: readonly string[] = []) => {
  noting?.set(name, { kind, fallback: fallback === null ? null : typeof fallback === 'boolean' ? (fallback ? '1' : '0') : String(fallback), options: [...options] });
};

export function recordNotes<T>(run: () => T): { result: T; noted: Map<string, Noted> } {
  noting = new Map();
  try {
    const result = run();
    return { result, noted: noting };
  } finally { noting = null; }
}

export interface ConfigContext { dataDir: string; artifactSkipDirs: string[]; effortProfiles: EffortProfile[] }

// Default-on switches turn off only for '0'; default-off ones turn on only for '1'.
export function flag(env: NodeJS.ProcessEnv, name: string, on: boolean): boolean {
  note(name, 'flag', on);
  return on ? env[name] !== '0' : env[name] === '1';
}

export function choice<T extends string>(env: NodeJS.ProcessEnv, name: string, options: readonly T[], fallback: T): T {
  note(name, 'choice', fallback, options);
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  if ((options as readonly string[]).includes(raw)) return raw as T;
  throw new Error(`${name} must be one of ${options.join(', ')}, got '${raw}'`);
}

export function int(env: NodeJS.ProcessEnv, name: string, fallback: number, min = 1): number {
  note(name, 'int', fallback);
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < min) throw new Error(`${name} must be ${min > 0 ? "a positive" : "a whole"} integer, got '${raw}'`);
  return value;
}

export const list = (raw: string | undefined) => (raw ?? '').split(/[,\r\n]+/).map((v) => v.trim()).filter(Boolean);

// Unset is off: a limit nobody asked for.
export function optionalInt(env: NodeJS.ProcessEnv, name: string): number | null {
  const value = env[name] ? int(env, name, 1) : null;
  note(name, 'int', null);
  return value;
}

// "name=value,name=value" over known names; names left out keep their default.
export function numberPairs<T extends Record<string, number>>(name: string, raw: string, defaults: T): T {
  const out: Record<string, number> = { ...defaults };
  for (const pair of list(raw)) {
    const [key, value] = pair.split('=').map((v) => v.trim());
    const n = Number(value);
    if (!(key in out) || !Number.isFinite(n) || n < 0) throw new Error(`${name} must be name=number pairs from ${Object.keys(defaults).join(', ')}, got '${raw}'`);
    out[key] = n;
  }
  return out as T;
}


export function fraction(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  note(name, 'number', fallback);
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number of zero or more, got '${raw}'`);
  return value;
}
