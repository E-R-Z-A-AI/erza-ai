import { RISK_TIERS, type RiskTier } from '../../../../contracts/api.ts';
import { choice, flag, int, list, type ConfigContext } from './parse.ts';

function notifyUrl(raw: string | undefined): string {
  if (!raw) return '';
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('ACC_NOTIFY_URL must be a full http or https address'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('ACC_NOTIFY_URL must be a full http or https address');
  return url.toString();
}

export interface ArtifactsConfig {
  artifactCacheMs: number;
  artifactWatch: boolean;
  artifactWatchMax: number;
  artifactMaxAgeMs: number;
  artifactWalkBatch: number;
  provenanceToleranceMs: number;
  artifactRecentMs: number;
  artifactSkipDirs: string[];
  artifactScanLimit: number;
  artifactDepth: number;
  artifactListLimit: number;
  artifactOutputTurns: number;
  artifactYoursShown: number;
  artifactPreviewBytes: number;
  artifactPreviewTicketMs: number;
  artifactDiffContext: number;
  artifactReviewPerFile: number;
  artifactReviewPerProject: number;
  artifactReviewTextChars: number;
  artifactReviewQuoteChars: number;
  artifactReviewContextChars: number;
  homeListLimit: number;
  inboxLimit: number;
  inboxKindLimit: number;
  inboxRecentDays: number;
  inboxDismissedMax: number;
  inboxNotesMax: number;
  inboxNoteChars: number;
  inboxKitCacheMs: number;
  inboxRunsCacheMs: number;
  inboxAnswerTiers: RiskTier[];
  inboxMemoryFoldAt: number;
  notifyUrl: string;
  notifyFormat: 'text' | 'json';
  notifyCheckMs: number;
  notifyIdleCheckMs: number;
  notifyTimeoutMs: number;
  evidenceDiffLimitLines: number;
  evidenceCommandLimit: number;
  evidenceGitTimeoutMs: number;
  evidenceGitOutputChars: number;
  evidenceWatchPatterns: string[];
  evidenceCheckCommands: string[];
}

function tiers(name: string, raw: string[]): RiskTier[] {
  const values = raw.map((v) => v.trim()).filter(Boolean);
  const unknown = values.filter((v) => !(RISK_TIERS as readonly string[]).includes(v));
  if (unknown.length) throw new Error(`${name} must list risk tiers from ${RISK_TIERS.join(', ')}, got '${unknown.join(', ')}'`);
  return values as RiskTier[];
}

export function artifactsConfig(env: NodeJS.ProcessEnv, { artifactSkipDirs }: ConfigContext): ArtifactsConfig {
  return {
    artifactCacheMs: int(env, 'ACC_ARTIFACT_CACHE_MS', 5_000),
    // Recursive watching on Linux places a watch on every folder; there the time-based reuse stays the default.
    artifactWatch: flag(env, 'ACC_ARTIFACT_WATCH', process.platform !== 'linux'),
    artifactWatchMax: int(env, 'ACC_ARTIFACT_WATCH_MAX', 64),
    artifactMaxAgeMs: int(env, 'ACC_ARTIFACT_MAX_AGE_MS', 600_000),
    artifactWalkBatch: int(env, 'ACC_ARTIFACT_WALK_BATCH', 64),
    provenanceToleranceMs: int(env, 'ACC_PROVENANCE_TOLERANCE_MS', 2_000),
    artifactRecentMs: int(env, 'ACC_ARTIFACT_RECENT_MS', 86_400_000),
    artifactSkipDirs,
    artifactScanLimit: int(env, 'ACC_ARTIFACT_SCAN_LIMIT', 20_000),
    artifactDepth: int(env, 'ACC_ARTIFACT_DEPTH', 8),
    artifactListLimit: int(env, 'ACC_ARTIFACT_LIST_LIMIT', 200),
    artifactOutputTurns: int(env, 'ACC_ARTIFACT_OUTPUT_TURNS', 40),
    artifactYoursShown: int(env, 'ACC_ARTIFACT_YOURS_SHOWN', 12),
    artifactPreviewBytes: int(env, 'ACC_ARTIFACT_PREVIEW_BYTES', 20_000_000),
    artifactPreviewTicketMs: int(env, 'ACC_ARTIFACT_PREVIEW_TICKET_MS', 600_000),
    artifactDiffContext: int(env, 'ACC_ARTIFACT_DIFF_CONTEXT', 3),
    artifactReviewPerFile: int(env, 'ACC_ARTIFACT_REVIEW_PER_FILE', 100),
    artifactReviewPerProject: int(env, 'ACC_ARTIFACT_REVIEW_PER_PROJECT', 2_000),
    artifactReviewTextChars: int(env, 'ACC_ARTIFACT_REVIEW_TEXT_CHARS', 4_000),
    artifactReviewQuoteChars: int(env, 'ACC_ARTIFACT_REVIEW_QUOTE_CHARS', 2_000),
    artifactReviewContextChars: int(env, 'ACC_ARTIFACT_REVIEW_CONTEXT_CHARS', 200),
    homeListLimit: int(env, 'ACC_HOME_LIST_LIMIT', 8),
    inboxLimit: int(env, 'ACC_INBOX_LIMIT', 60),
    inboxKindLimit: int(env, 'ACC_INBOX_KIND_LIMIT', 20),
    inboxRecentDays: int(env, 'ACC_INBOX_RECENT_DAYS', 7),
    inboxDismissedMax: int(env, 'ACC_INBOX_DISMISSED_MAX', 500),
    inboxNotesMax: int(env, 'ACC_INBOX_NOTES_MAX', 50),
    inboxNoteChars: int(env, 'ACC_INBOX_NOTE_CHARS', 2_000),
    inboxKitCacheMs: int(env, 'ACC_INBOX_KIT_CACHE_MS', 300_000),
    inboxRunsCacheMs: int(env, 'ACC_INBOX_RUNS_CACHE_MS', 600_000, 0),
    notifyUrl: notifyUrl(env.ACC_NOTIFY_URL),
    notifyFormat: choice(env, 'ACC_NOTIFY_FORMAT', ['text', 'json'] as const, 'text'),
    notifyCheckMs: int(env, 'ACC_NOTIFY_CHECK_MS', 30_000),
    notifyIdleCheckMs: int(env, 'ACC_NOTIFY_IDLE_CHECK_MS', 300_000, 0),
    notifyTimeoutMs: int(env, 'ACC_NOTIFY_TIMEOUT_MS', 10_000),
    inboxMemoryFoldAt: int(env, 'ACC_INBOX_MEMORY_FOLD_AT', 3),
    inboxAnswerTiers: tiers('ACC_INBOX_ANSWER_TIERS', (env.ACC_INBOX_ANSWER_TIERS ?? 'read,write,network').split(',')),
    evidenceDiffLimitLines: int(env, 'ACC_EVIDENCE_DIFF_LIMIT_LINES', 800),
    evidenceCommandLimit: int(env, 'ACC_EVIDENCE_COMMAND_LIMIT', 40),
    evidenceGitTimeoutMs: int(env, 'ACC_EVIDENCE_GIT_TIMEOUT_MS', 15_000),
    evidenceGitOutputChars: int(env, 'ACC_EVIDENCE_GIT_OUTPUT_CHARS', 2_000_000),
    evidenceWatchPatterns: (env.ACC_EVIDENCE_WATCH_PATTERNS ?? 'package-lock.json,pnpm-lock.yaml,yarn.lock,bun.lock,bun.lockb,Cargo.lock,poetry.lock,Gemfile.lock,composer.lock,go.sum,tsconfig*.json,vite.config.*,webpack.config.*,rollup.config.*,.github/workflows/*,.gitlab-ci.yml,Dockerfile,docker-compose*.yml').split(',').map((p) => p.trim()).filter(Boolean),
    // A project's own check commands, beside the built-in test, build and lint table in features/evidence/checked.ts.
    evidenceCheckCommands: list(env.ACC_EVIDENCE_CHECK_COMMANDS),
  };
}
