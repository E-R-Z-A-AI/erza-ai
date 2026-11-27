import os from 'node:os';
import path from 'node:path';
import { flag, int, list, note, type ConfigContext } from './parse.ts';

export interface IsolationConfig {
  agentToolFileBytes: number;
  agentToolTextChars: number;
  agentToolTimeoutMs: number;
  untrustedLabelChars: number;
  scanMaxChars: number;
  scanPhrases: boolean;
  scanContextFiles: string[];
  scanContextFileLimit: number;
  isolationDir: string;
  isolationLegacyDir: string;
  isolationWorktreeLimit: number;
  isolationGitTimeoutMs: number;
  isolationGitOutputChars: number;
  isolationDiffChars: number;
  isolationFileDiffChars: number;
  isolationSlugChars: number;
  isolationCarryMaxFiles: number;
  isolationCarryFileBytes: number;
  isolationSeedDirs: string[];
  isolationSeedSkipDirs: string[];
  isolationSeedDepth: number;
  isolationSeedMaxFiles: number;
  isolationSeedMaxBytes: number;
  restoreDir: string;
  restoreSkipDirs: string[];
  restoreMaxFiles: number;
  restoreMaxBytes: number;
  restoreMaxFileBytes: number;
  restoreKeep: number;
  restoreStoreBytes: number;
  restoreGcEvery: number;
  restoreGitTimeoutMs: number;
  restoreGitOutputChars: number;
  restoreDiffChars: number;
  restoreFileDiffChars: number;
  restoreScanConcurrency: number;
  teamMaxParallel: number;
  teamMaxTasks: number;
  planMode: boolean;
  planMaxSteps: number;
  planStepRetries: number;
  planPlannerProfile: string;
  planPlannerMode: string;
  planSuggestFiles: number;
}

const sameDir = (p: string) => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
const within = (root: string, p: string) => { const r = path.relative(sameDir(root), sameDir(p)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

// An agent works inside a copy, so the copies' folder must not sit with ERZA's keys or spread over a whole drive or home.
export function isolationDirProblem(dir: string, dataDir: string, setting = 'ACC_ISOLATION_DIR'): string | null {
  const d = sameDir(dir);
  if (d === sameDir(os.homedir())) return `${setting} (${dir}) is your home folder. Choose a folder of its own, such as ${path.join(os.homedir(), 'erza-copies')}.`;
  if (d === sameDir(path.parse(d).root)) return `${setting} (${dir}) is a drive root. Choose a folder of its own.`;
  if (within(dataDir, dir) || within(dir, dataDir)) return `${setting} (${dir}) is, contains or lies inside ERZA's data folder, which holds its keys. Choose a folder outside it.`;
  if (d === sameDir(os.tmpdir())) return `${setting} (${dir}) is the system temp folder, which other programs clean and share. Choose a folder of its own.`;
  return null;
}

export function isolationConfig(env: NodeJS.ProcessEnv, { dataDir, artifactSkipDirs }: ConfigContext): IsolationConfig {
  const isolationDir = env.ACC_ISOLATION_DIR || `${path.resolve(dataDir)}-worktrees`;
  const problem = isolationDirProblem(isolationDir, dataDir);
  if (problem) throw new Error(problem);
  return {
    agentToolFileBytes: int(env, 'ACC_AGENT_TOOL_FILE_BYTES', 200_000_000),
    agentToolTextChars: int(env, 'ACC_AGENT_TOOL_TEXT_CHARS', 100_000),
    agentToolTimeoutMs: int(env, 'ACC_AGENT_TOOL_TIMEOUT_MS', 600_000),
    untrustedLabelChars: int(env, 'ACC_UNTRUSTED_LABEL_CHARS', 120),
    scanMaxChars: int(env, 'ACC_SCAN_MAX_CHARS', 200_000),
    scanPhrases: flag(env, 'ACC_SCAN_PHRASES', true),
    // Files and folders in a project that agent runtimes load themselves; read only to show what the check finds.
    scanContextFiles: (env.ACC_SCAN_CONTEXT_FILES ?? 'AGENTS.md,CLAUDE.md,.agents').split(',').map((f) => f.trim()).filter(Boolean),
    scanContextFileLimit: int(env, 'ACC_SCAN_CONTEXT_FILE_LIMIT', 200),
    isolationDir,
    // Where copies were made before they moved out of the data folder; still scanned and still left out of backups.
    isolationLegacyDir: path.join(dataDir, 'worktrees'),
    isolationWorktreeLimit: int(env, 'ACC_ISOLATION_WORKTREE_LIMIT', 10),
    isolationGitTimeoutMs: int(env, 'ACC_ISOLATION_GIT_TIMEOUT_MS', 120_000),
    isolationGitOutputChars: int(env, 'ACC_ISOLATION_GIT_OUTPUT_CHARS', 200_000),
    isolationDiffChars: int(env, 'ACC_ISOLATION_DIFF_CHARS', 400_000),
    isolationFileDiffChars: int(env, 'ACC_ISOLATION_FILE_DIFF_CHARS', 60_000),
    isolationSlugChars: int(env, 'ACC_ISOLATION_SLUG_CHARS', 40),
    isolationCarryMaxFiles: int(env, 'ACC_ISOLATION_CARRY_MAX_FILES', 2000),
    isolationCarryFileBytes: int(env, 'ACC_ISOLATION_CARRY_FILE_BYTES', 5_000_000),
    isolationSeedDirs: list(env.ACC_ISOLATION_SEED_DIRS),
    isolationSeedSkipDirs: env.ACC_ISOLATION_SEED_SKIP_DIRS === undefined ? ['.git', 'node_modules'] : list(env.ACC_ISOLATION_SEED_SKIP_DIRS),
    isolationSeedDepth: int(env, 'ACC_ISOLATION_SEED_DEPTH', 8),
    isolationSeedMaxFiles: int(env, 'ACC_ISOLATION_SEED_MAX_FILES', 20_000),
    isolationSeedMaxBytes: int(env, 'ACC_ISOLATION_SEED_MAX_BYTES', 500_000_000),
    restoreDir: env.ACC_RESTORE_DIR ?? path.join(dataDir, 'restore-points'),
    restoreSkipDirs: env.ACC_RESTORE_SKIP_DIRS === undefined ? artifactSkipDirs : list(env.ACC_RESTORE_SKIP_DIRS),
    restoreMaxFiles: int(env, 'ACC_RESTORE_MAX_FILES', 20_000),
    restoreMaxBytes: int(env, 'ACC_RESTORE_MAX_BYTES', 1_000_000_000),
    restoreMaxFileBytes: int(env, 'ACC_RESTORE_MAX_FILE_BYTES', 100_000_000),
    restoreKeep: int(env, 'ACC_RESTORE_KEEP', 50),
    restoreStoreBytes: int(env, 'ACC_RESTORE_STORE_BYTES', 5_000_000_000),
    restoreGcEvery: int(env, 'ACC_RESTORE_GC_EVERY', 50),
    restoreGitTimeoutMs: int(env, 'ACC_RESTORE_GIT_TIMEOUT_MS', 120_000),
    restoreGitOutputChars: int(env, 'ACC_RESTORE_GIT_OUTPUT_CHARS', 4_000_000),
    restoreDiffChars: int(env, 'ACC_RESTORE_DIFF_CHARS', 400_000),
    restoreFileDiffChars: int(env, 'ACC_RESTORE_FILE_DIFF_CHARS', 60_000),
    restoreScanConcurrency: int(env, 'ACC_RESTORE_SCAN_CONCURRENCY', 32),
    teamMaxParallel: int(env, 'ACC_TEAM_MAX_PARALLEL', 4),
    teamMaxTasks: int(env, 'ACC_TEAM_MAX_TASKS', 20),
    planMode: flag(env, 'ACC_PLAN_MODE', false),
    planMaxSteps: int(env, 'ACC_PLAN_MAX_STEPS', 8),
    planStepRetries: int(env, 'ACC_PLAN_STEP_RETRIES', 1, 0),
    planPlannerProfile: env.ACC_PLAN_PLANNER_PROFILE ?? 'planner',
    planPlannerMode: env.ACC_PLAN_PLANNER_MODE ?? 'plan',
    planSuggestFiles: int(env, 'ACC_PLAN_SUGGEST_FILES', 5),
  };
}
