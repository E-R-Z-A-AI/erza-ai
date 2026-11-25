import path from 'node:path';
import { flag, int, list, type ConfigContext } from './parse.ts';
import { WHISPER_SERVICE, withChosenModel } from './whisper-model.ts';

export interface ManagedServiceSpec { name: string; command: string; args: string[]; cwd: string | null; healthUrl: string }

export interface PlatformConfig {
  noOpen: boolean;
  pairingTtlMs: number;
  browserSessionMs: number;
  services: ManagedServiceSpec[];
  serviceStartTimeoutMs: number;
  serviceHealthPollMs: number;
  serviceBackoffMs: number;
  serviceBackoffMaxMs: number;
  serviceRestartLimit: number;
  backupDir: string;
  backupKeep: number;
  sessionHistoryLimit: number;
  doctorMinFreeBytes: number;
  autostartTaskName: string;
  updateCheckMs: number;
  updateCommitsShown: number;
  updateIgnoredPaths: string[];
  updateBuildTimeoutMs: number;
  updateStartCheckTimeoutMs: number;
  updateRestartTimeoutMs: number;
  updateLog: string;
  updateOutputLog: string;
  perfMetrics: boolean;
}

// Whitespace-separated, with double quotes around an argument that holds spaces (a Windows model path).
export function splitArgs(raw: string): string[] {
  return [...raw.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

const argsOf = (name: string, args: string[], chosen: string | undefined): string[] => (name === WHISPER_SERVICE && chosen ? withChosenModel(args, chosen) : args);

// Named in ACC_SERVICES; per name, by convention: ACC_SERVICE_<NAME>_CMD, _ARGS, _CWD, _HEALTH_URL.
function managedServices(env: NodeJS.ProcessEnv): ManagedServiceSpec[] {
  return list(env.ACC_SERVICES).map((name) => {
    const key = (field: string) => `ACC_SERVICE_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_${field}`;
    const command = env[key('CMD')] ?? '';
    const healthUrl = env[key('HEALTH_URL')] ?? '';
    if (!command) throw new Error(`ACC_SERVICES names '${name}', so ${key('CMD')} must say which program to start.`);
    if (!/^https?:\/\//.test(healthUrl)) throw new Error(`${key('HEALTH_URL')} must be the http address that answers once '${name}' is up, got '${healthUrl}'`);
    return { name, command, args: argsOf(name, splitArgs(env[key('ARGS')] ?? ''), env.ACC_VOICE_WHISPER_MODEL), cwd: env[key('CWD')] || null, healthUrl };
  });
}

export function platformConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): PlatformConfig {
  return {
    noOpen: flag(env, 'ACC_NO_OPEN', false),
    pairingTtlMs: int(env, 'ACC_PAIRING_TTL_SECONDS', 120) * 1000,
    browserSessionMs: int(env, 'ACC_BROWSER_SESSION_HOURS', 168) * 3_600_000,
    services: managedServices(env),
    serviceStartTimeoutMs: int(env, 'ACC_SERVICE_START_TIMEOUT_MS', 60_000),
    serviceHealthPollMs: int(env, 'ACC_SERVICE_HEALTH_POLL_MS', 500),
    serviceBackoffMs: int(env, 'ACC_SERVICE_BACKOFF_MS', 2_000),
    serviceBackoffMaxMs: int(env, 'ACC_SERVICE_BACKOFF_MAX_MS', 60_000),
    serviceRestartLimit: int(env, 'ACC_SERVICE_RESTART_LIMIT', 5),
    // Beside the data folder, not in it: a restore replaces the data folder whole.
    backupDir: env.ACC_BACKUP_DIR ?? `${dataDir}-backups`,
    backupKeep: int(env, 'ACC_BACKUP_KEEP', 10),
    sessionHistoryLimit: int(env, 'ACC_SESSION_HISTORY_LIMIT', 2_000),
    doctorMinFreeBytes: int(env, 'ACC_DOCTOR_MIN_FREE_BYTES', 1_000_000_000),
    autostartTaskName: env.ACC_AUTOSTART_TASK_NAME ?? 'ERZA',
    updateCheckMs: int(env, 'ACC_UPDATE_CHECK_MS', 60_000),
    updateCommitsShown: int(env, 'ACC_UPDATE_COMMITS_SHOWN', 10),
    updateIgnoredPaths: list(env.ACC_UPDATE_IGNORED_PATHS ?? 'docs/,.agents/,design/,comp/'),
    updateBuildTimeoutMs: int(env, 'ACC_UPDATE_BUILD_TIMEOUT_MS', 300_000),
    updateStartCheckTimeoutMs: int(env, 'ACC_UPDATE_START_CHECK_TIMEOUT_MS', 60_000),
    updateRestartTimeoutMs: int(env, 'ACC_UPDATE_RESTART_TIMEOUT_MS', 60_000),
    updateLog: env.ACC_UPDATE_LOG ?? path.join(dataDir, 'update.log'),
    updateOutputLog: env.ACC_UPDATE_OUTPUT_LOG ?? path.join(dataDir, 'erza-output.log'),
    perfMetrics: flag(env, 'ACC_PERF_METRICS', false),
  };
}
