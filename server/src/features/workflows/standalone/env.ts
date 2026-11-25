import fs from 'node:fs';

export function loadDotEnv(file: string, env: NodeJS.ProcessEnv): void {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    const value = m[2].replace(/^(["'])(.*)\1$/, '$2');
    if (env[m[1]] === undefined && value !== '') env[m[1]] = value;
  }
}

export interface EnvSpec { env: { name: string; required: boolean }[]; secrets: { name: string }[] }

export function missingEnv(spec: EnvSpec, env: NodeJS.ProcessEnv): string[] {
  return [...spec.env.filter((e) => e.required).map((e) => e.name), ...spec.secrets.map((s) => s.name)].filter((n) => !env[n]);
}

export function interpolate(text: string, env: NodeJS.ProcessEnv): string {
  return text.replace(/\{\{\s*(env|secret)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (_, kind: string, name: string) => {
    const value = env[name];
    if (value === undefined || value === '') throw new Error(`${kind === 'env' ? 'The environment value' : 'The secret'} ${name} is not set. Put it in .env or the environment.`);
    return value;
  });
}
