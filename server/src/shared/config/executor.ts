import path from 'node:path';
import { RISK_FLAGS, type RiskFlagKind } from '../../../../contracts/api.ts';
import { choice, flag, int, list, type ConfigContext } from './parse.ts';

export interface ExecutorConfig {
  executorUnattended: boolean;
  executorDir: string;
  executorShell: string;
  executorTimeoutMs: number;
  executorOutputChars: number;
  executorResultChars: number;
  executorResultFiles: number;
  executorWriteMaxBytes: number;
  executorFilesListed: number;
  executorEnvAllow: string[];
  executorHideTools: string[];
  executorReadOnlyModes: string[];
  executorToolsServer: string;
  executorRiskFlags: RiskFlagKind[];
  executorAllowlist: string[];
  executorAllowedScripts: string[];
  executorDenyFlags: string[];
  executorAllowInstalls: boolean;
  executorSandbox: 'none' | 'docker';
  executorSandboxDocker: string;
  executorSandboxImage: string;
  executorSandboxNetwork: string;
  executorSandboxMountPath: string;
  executorSandboxUser: string;
  executorSandboxPidsLimit: number;
  executorSandboxMemory: string;
  executorSandboxCpus: string;
  executorSandboxRemoveWaitMs: number;
  executorSandboxTmpSize: string;
  executorSandboxShell: string;
  executorSandboxEnvAllow: string[];
  executorSandboxHealthTimeoutMs: number;
}

const ALLOWLIST = [
  'git status', 'git diff', 'git log', 'git show', 'git rev-parse', 'git ls-files', 'git --version',
  'ls', 'dir', 'pwd', 'Get-Location', 'Get-ChildItem', 'cat', 'type', 'Get-Content', 'head', 'tail', 'wc', 'rg', 'grep', 'Select-String',
  'npm test', 'npx vitest run', 'npx tsc', 'tsc', 'node --version', 'npm --version',
  'dotnet build', 'dotnet test', 'cargo build', 'cargo test', 'pytest', 'go test', 'git add', 'git commit',
  'npm install', 'npm ci', 'pnpm install', 'yarn install', 'bun install',
].join(',');

export function executorConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): ExecutorConfig {
  const flags = list(env.ACC_EXECUTOR_RISK_FLAGS ?? 'deletion,money,secrets,production,sends-out');
  const unknown = flags.find((f) => !(RISK_FLAGS as readonly string[]).includes(f));
  if (unknown) throw new Error(`ACC_EXECUTOR_RISK_FLAGS must name risk flags from ${RISK_FLAGS.join(', ')}, got '${unknown}'`);
  return {
    executorUnattended: flag(env, 'ACC_EXECUTOR_UNATTENDED', false),
    executorDir: env.ACC_EXECUTOR_DIR ?? path.join(dataDir, 'executor'),
    executorShell: env.ACC_EXECUTOR_SHELL ?? (process.platform === 'win32' ? 'powershell.exe -NoProfile -NonInteractive -Command' : 'sh -c'),
    executorTimeoutMs: int(env, 'ACC_EXECUTOR_TIMEOUT_MS', 120_000),
    executorOutputChars: int(env, 'ACC_EXECUTOR_OUTPUT_CHARS', 20_000),
    executorResultChars: int(env, 'ACC_EXECUTOR_RESULT_CHARS', 4_000),
    executorResultFiles: int(env, 'ACC_EXECUTOR_RESULT_FILES', 20),
    executorWriteMaxBytes: int(env, 'ACC_EXECUTOR_WRITE_MAX_BYTES', 2_000_000),
    executorFilesListed: int(env, 'ACC_EXECUTOR_FILES_LISTED', 200),
    // Nothing else is passed on: a token in ERZA's own environment never reaches an agent's command.
    executorEnvAllow: list(env.ACC_EXECUTOR_ENV_ALLOW ?? 'PATH,PATHEXT,SYSTEMROOT,COMSPEC,WINDIR,TEMP,TMP,TMPDIR,HOME,USERPROFILE,LANG,LC_ALL,TERM'),
    executorHideTools: list(env.ACC_EXECUTOR_HIDE_TOOLS ?? 'Bash,PowerShell,Write,Edit,MultiEdit,NotebookEdit,Monitor,BashOutput,KillShell'),
    executorReadOnlyModes: list(env.ACC_EXECUTOR_READ_ONLY_MODES ?? 'plan,read-only'),
    executorToolsServer: env.ACC_EXECUTOR_TOOLS_SERVER ?? path.resolve(import.meta.dirname, '../../../../mcp-server/executor-tools.ts'),
    executorRiskFlags: flags as RiskFlagKind[],
    // A command line runs only when each of its parts starts with one of these (words; * matches any text).
    executorAllowlist: list(env.ACC_EXECUTOR_ALLOWLIST ?? ALLOWLIST),
    executorAllowedScripts: list(env.ACC_EXECUTOR_ALLOWED_SCRIPTS ?? 'test,lint,typecheck,build'),
    executorDenyFlags: list(env.ACC_EXECUTOR_DENY_FLAGS ?? '--pre,--pre-glob,--output,--ext-diff,--textconv,--exec,--open-files-in-pager,--upload-pack,--receive-pack,--hostname-bin,-exec,-toolexec,--toolexec,-vettool,--vettool'),
    executorAllowInstalls: flag(env, 'ACC_EXECUTOR_ALLOW_INSTALLS', false),
    executorSandbox: choice(env, 'ACC_EXECUTOR_SANDBOX', ['none', 'docker'] as const, 'none'),
    executorSandboxDocker: env.ACC_EXECUTOR_SANDBOX_DOCKER ?? 'docker',
    executorSandboxImage: env.ACC_EXECUTOR_SANDBOX_IMAGE ?? 'node:24-slim',
    executorSandboxNetwork: env.ACC_EXECUTOR_SANDBOX_NETWORK ?? 'none',
    executorSandboxMountPath: env.ACC_EXECUTOR_SANDBOX_MOUNT_PATH ?? '/work',
    executorSandboxUser: env.ACC_EXECUTOR_SANDBOX_USER ?? '65534:65534',
    executorSandboxPidsLimit: int(env, 'ACC_EXECUTOR_SANDBOX_PIDS_LIMIT', 256),
    executorSandboxMemory: env.ACC_EXECUTOR_SANDBOX_MEMORY ?? '512m',
    executorSandboxCpus: env.ACC_EXECUTOR_SANDBOX_CPUS ?? '1',
    executorSandboxRemoveWaitMs: int(env, 'ACC_EXECUTOR_SANDBOX_REMOVE_WAIT_MS', 15_000),
    executorSandboxTmpSize: env.ACC_EXECUTOR_SANDBOX_TMP_SIZE ?? '64m',
    executorSandboxShell: env.ACC_EXECUTOR_SANDBOX_SHELL ?? 'sh -c',
    // The container gets only these, and only when ERZA's own environment has them.
    executorSandboxEnvAllow: list(env.ACC_EXECUTOR_SANDBOX_ENV_ALLOW ?? 'LANG,LC_ALL,TERM'),
    executorSandboxHealthTimeoutMs: int(env, 'ACC_EXECUTOR_SANDBOX_HEALTH_TIMEOUT_MS', 15_000),
  };
}
