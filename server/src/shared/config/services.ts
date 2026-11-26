import { list } from './parse.ts';
import { WHISPER_SERVICE, withChosenModel } from './whisper-model.ts';

export interface ManagedServiceSpec { name: string; command: string; args: string[]; cwd: string | null; healthUrl: string }
export interface SkippedService { name: string; reason: string }

// Whitespace-separated, with double quotes around an argument that holds spaces (a Windows model path).
export function splitArgs(raw: string): string[] {
  return [...raw.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

const flagValue = (args: string[], flag: string): string | null => {
  const at = args.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
  if (at < 0) return null;
  return args[at].includes('=') ? args[at].slice(flag.length + 1) : args[at + 1] ?? null;
};

// Only a service that names its own --port gives an unambiguous address; the host defaults to this computer.
export function healthUrlFromArgs(args: string[]): string | null {
  const port = flagValue(args, '--port');
  if (!port || !/^\d{1,5}$/.test(port)) return null;
  const host = flagValue(args, '--host') ?? '127.0.0.1';
  if (!/^[A-Za-z0-9.-]+$/.test(host)) return null;
  return `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}/`;
}

const argsOf = (name: string, args: string[], chosen: string | undefined): string[] => (name === WHISPER_SERVICE && chosen ? withChosenModel(args, chosen) : args);

// Named in ACC_SERVICES; per name, by convention: ACC_SERVICE_<NAME>_CMD, _ARGS, _CWD, _HEALTH_URL.
// A service that cannot be set up is skipped with its reason, so an older .env never stops ERZA from starting.
export function managedServices(env: NodeJS.ProcessEnv): { services: ManagedServiceSpec[]; skipped: SkippedService[] } {
  const services: ManagedServiceSpec[] = [];
  const skipped: SkippedService[] = [];
  for (const name of list(env.ACC_SERVICES)) {
    const key = (field: string) => `ACC_SERVICE_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_${field}`;
    const skip = (reason: string) => { skipped.push({ name, reason }); };
    const command = env[key('CMD')] ?? '';
    if (!command) { skip(`${key('CMD')} is not set, so ERZA does not know which program to start.`); continue; }
    let args: string[];
    try { args = argsOf(name, splitArgs(env[key('ARGS')] ?? ''), env.ACC_VOICE_WHISPER_MODEL); } catch (error) { skip((error as Error).message); continue; }
    const given = env[key('HEALTH_URL')] ?? '';
    const healthUrl = given || healthUrlFromArgs(args) || '';
    if (!/^https?:\/\//.test(healthUrl)) {
      skip(given ? `${key('HEALTH_URL')} must be the http address that answers once '${name}' is up, got '${given}'.` : `${key('HEALTH_URL')} is not set and --port is not in ${key('ARGS')}, so ERZA cannot tell when '${name}' is up. Set ${key('HEALTH_URL')} in .env.`);
      continue;
    }
    services.push({ name, command, args, cwd: env[key('CWD')] || null, healthUrl });
  }
  return { services, skipped };
}
