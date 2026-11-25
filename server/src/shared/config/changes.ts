import { int, list } from './parse.ts';

export interface ChangesConfig {
  gh: string;
  evidencePrCacheMs: number;
  evidencePrTimeoutMs: number;
  evidencePrOutputChars: number;
  evidenceChangesFiles: number;
  evidenceChangesChars: number;
  evidenceChangesFileChars: number;
  evidenceChangesBranches: number;
  evidenceChangesBranchChars: number;
  evidenceChangesBases: string[];
}

export function changesConfig(env: NodeJS.ProcessEnv): ChangesConfig {
  return {
    gh: env.ACC_EVIDENCE_GH ?? 'gh',
    evidencePrCacheMs: int(env, 'ACC_EVIDENCE_PR_CACHE_MS', 60_000, 0),
    evidencePrTimeoutMs: int(env, 'ACC_EVIDENCE_PR_TIMEOUT_MS', 15_000),
    evidencePrOutputChars: int(env, 'ACC_EVIDENCE_PR_OUTPUT_CHARS', 200_000),
    evidenceChangesFiles: int(env, 'ACC_EVIDENCE_CHANGES_FILES', 200),
    evidenceChangesChars: int(env, 'ACC_EVIDENCE_CHANGES_CHARS', 400_000),
    evidenceChangesFileChars: int(env, 'ACC_EVIDENCE_CHANGES_FILE_CHARS', 60_000),
    evidenceChangesBranches: int(env, 'ACC_EVIDENCE_CHANGES_BRANCHES', 100),
    evidenceChangesBranchChars: int(env, 'ACC_EVIDENCE_CHANGES_BRANCH_CHARS', 200),
    evidenceChangesBases: list(env.ACC_EVIDENCE_CHANGES_BASES ?? 'main,master'),
  };
}
