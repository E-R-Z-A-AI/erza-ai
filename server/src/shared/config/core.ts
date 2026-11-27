import os from 'node:os';
import path from 'node:path';
import { parseEffortProfiles } from '../effort-profiles.ts';
import { publicHosts, remoteHosts } from '../remote.ts';
import { flag, int, type ConfigContext } from './parse.ts';

export interface CoreConfig {
  host: string;
  port: number;
  devPort: number;
  runnerAdminPort: number;
  cliPollMs: number;
  dataDir: string;
  webDist: string;
  docsDir: string;
  allowedOrigins: string[];
  remoteHosts: string[];
  publicHosts: string[];
  remoteUsers: string[];
  remoteFull: boolean;
  cliFull: boolean;
  remoteAuditMs: number;
  apiBodyBytes: number;
  apiBodyTimeoutMs: number;
  databaseUrl: string;
  databaseMaxConnections: number;
  databaseRetryMs: number;
}

function defaultDataDir(): string {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'agent-command-center');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'agent-command-center');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'agent-command-center');
}

export const dataDirOf = (env: NodeJS.ProcessEnv): string => env.ACC_DATA_DIR ?? defaultDataDir();

export function coreConfig(env: NodeJS.ProcessEnv): { core: CoreConfig; ctx: ConfigContext } {
  const effortProfiles = parseEffortProfiles(env.ACC_PROFILES, 'ACC_PROFILES');
  const port = int(env, 'ACC_PORT', 4517);
  const host = env.ACC_HOST ?? '127.0.0.1';
  const devPort = int(env, 'ACC_DEV_PORT', 5173);
  const devOrigins = [`http://127.0.0.1:${devPort}`, `http://localhost:${devPort}`];
  const extra = (env.ACC_ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  const dataDir = dataDirOf(env);
  const remote = remoteHosts(env.ACC_REMOTE_HOSTS);
  const tunnels = publicHosts(env.ACC_PUBLIC_HOSTS, remote);
  const artifactSkipDirs = (env.ACC_ARTIFACT_SKIP_DIRS ?? 'node_modules,dist,build,out,target,bin,obj,vendor,coverage,test-results,__pycache__,venv').split(',').map((d) => d.trim()).filter(Boolean);
  const core: CoreConfig = {
    host,
    port,
    devPort,
    runnerAdminPort: int(env, 'ACC_RUNNER_ADMIN_PORT', 4591),
    cliPollMs: int(env, 'ACC_CLI_POLL_MS', 2_000),
    dataDir,
    webDist: env.ACC_WEB_DIST ?? path.resolve(import.meta.dirname, '../../../../web/dist'),
    docsDir: env.ACC_DOCS_DIR ?? path.resolve(import.meta.dirname, '../../../../docs'),
    allowedOrigins: [`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...devOrigins, ...extra, ...remote.map((h) => `https://${h}`)],
    remoteHosts: remote,
    publicHosts: tunnels,
    remoteUsers: (env.ACC_REMOTE_USERS ?? '').split(',').map((u) => u.trim().toLowerCase()).filter(Boolean),
    remoteFull: flag(env, 'ACC_REMOTE_FULL', false),
    cliFull: flag(env, 'ACC_CLI_FULL', false),
    remoteAuditMs: int(env, 'ACC_REMOTE_AUDIT_MS', 3_600_000),
    apiBodyBytes: int(env, 'ACC_API_BODY_BYTES', 10_000_000),
    apiBodyTimeoutMs: int(env, 'ACC_API_BODY_TIMEOUT_MS', 60_000),
    databaseUrl: env.ACC_DATABASE_URL?.trim() ?? '',
    databaseMaxConnections: int(env, 'ACC_DATABASE_MAX_CONNECTIONS', 10),
    databaseRetryMs: int(env, 'ACC_DATABASE_RETRY_MS', 1_000, 0),
  };
  // A forward-slash path on Windows would not compare equal to the joined file paths the static server checks.
  core.webDist = path.resolve(core.webDist);
  return { core, ctx: { dataDir, artifactSkipDirs, effortProfiles } };
}
