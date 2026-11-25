import os from 'node:os';
import path from 'node:path';
import { int, list } from './parse.ts';

const CREDENTIAL_FOLDERS = ['.ssh', '.aws', '.azure', '.config/gcloud', '.kube', '.docker', '.gnupg', '.config/gh', '.netrc', '.git-credentials', '.npmrc', '.pypirc'];

function browserProfiles(home: string): string[] {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    const roaming = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
    return [path.join(local, 'Google', 'Chrome'), path.join(local, 'Microsoft', 'Edge'), path.join(local, 'BraveSoftware'), path.join(roaming, 'Mozilla'), path.join(local, 'Mozilla')];
  }
  if (process.platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support');
    return ['Google/Chrome', 'Microsoft Edge', 'BraveSoftware', 'Firefox'].map((d) => path.join(support, d));
  }
  return ['google-chrome', 'chromium', 'microsoft-edge', 'BraveSoftware'].map((d) => path.join(home, '.config', d)).concat(path.join(home, '.mozilla'));
}

// Whole app-data roots hold every program's tokens; the system folders hold host config, processes and the Docker socket.
function hostFolders(home: string): string[] {
  if (process.platform === 'win32') return [process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local')];
  const system = ['/etc', '/proc', '/sys', '/run', '/var/run', '/root'];
  return process.platform === 'darwin' ? [path.join(home, 'Library'), ...system, '/private/etc', '/private/var/run'] : system;
}

const expandHome = (entry: string, home: string) => path.resolve(/^~(?=$|[\/])/.test(entry) ? path.join(home, entry.slice(1)) : entry);

export interface CodeSandboxConfig {
  codeSandboxLevels: number[];
  codeSandboxWallMs: number;
  codeSandboxMemoryMb: number;
  codeSandboxOutputBytes: number;
  codeSandboxProcesses: number;
  codeSandboxProxyImage: string;
  codeSandboxProxyPort: number;
  codeSandboxStartTimeoutMs: number;
  codeSandboxPoolSize: number;
  codeSandboxPoolIdleMs: number;
  codeSandboxGrantsPath: string;
  codeSandboxStepPath: string;
  codeReadHome: string;
  codeReadDeny: string[];
  codeReadAllow: string[];
}

export function codeSandboxConfig(env: NodeJS.ProcessEnv): CodeSandboxConfig {
  const levels = list(env.ACC_CODE_SANDBOX_LEVELS ?? '2').map((l) => Number(l));
  if (levels.some((l) => ![1, 2, 3].includes(l))) throw new Error('ACC_CODE_SANDBOX_LEVELS must list levels from 1, 2 and 3.');
  const home = os.homedir();
  return {
    codeSandboxLevels: levels,
    codeSandboxWallMs: int(env, 'ACC_CODE_SANDBOX_WALL_MS', 30_000),
    codeSandboxMemoryMb: int(env, 'ACC_CODE_SANDBOX_MEMORY_MB', 256),
    codeSandboxOutputBytes: int(env, 'ACC_CODE_SANDBOX_OUTPUT_BYTES', 1_000_000),
    codeSandboxProcesses: int(env, 'ACC_CODE_SANDBOX_PROCESSES', 64),
    codeSandboxProxyImage: env.ACC_CODE_SANDBOX_PROXY_IMAGE ?? env.ACC_EXECUTOR_SANDBOX_IMAGE ?? 'node:24-slim',
    codeSandboxProxyPort: int(env, 'ACC_CODE_SANDBOX_PROXY_PORT', 3128),
    codeSandboxStartTimeoutMs: int(env, 'ACC_CODE_SANDBOX_START_TIMEOUT_MS', 20_000),
    codeSandboxPoolSize: int(env, 'ACC_CODE_SANDBOX_POOL_SIZE', 1, 0),
    codeSandboxPoolIdleMs: int(env, 'ACC_CODE_SANDBOX_POOL_IDLE_MS', 600_000),
    codeSandboxGrantsPath: env.ACC_CODE_SANDBOX_GRANTS_PATH ?? '/grants',
    codeSandboxStepPath: env.ACC_CODE_SANDBOX_STEP_PATH ?? '/step',
    codeReadHome: home,
    codeReadDeny: [...CREDENTIAL_FOLDERS.map((f) => path.join(home, f)), ...browserProfiles(home), ...hostFolders(home), ...list(env.ACC_CODE_READ_DENY).map((e) => expandHome(e, home))],
    codeReadAllow: list(env.ACC_CODE_READ_ALLOW).map((e) => expandHome(e, home)),
  };
}
