import { flag, fraction, int } from './parse.ts';

export interface BoardConfig {
  boardCardLimit: number;
  boardTitleChars: number;
  boardDescriptionChars: number;
  boardCommentChars: number;
  boardCommentsMax: number;
  boardCriterionChars: number;
  boardLabelChars: number;
  boardLinkChars: number;
  boardCriteriaMax: number;
  boardLabelsMax: number;
  boardBlockersMax: number;
  boardLinksMax: number;
  boardPage: number;
  boardActivityPage: number;
  boardPositionStep: number;
  boardPositionMinGap: number;
  boardKitTasksMax: number;
  boardKitReasonChars: number;
  boardKitAuto: boolean;
  boardKitAutoMs: number;
  stagedGitRetries: number;
  stagedGitRetryMs: number;
  boardBranchPrefix: string;
  boardBranchSlugChars: number;
  boardStartAllMax: number;
  boardSmart: boolean;
  boardWriterProfile: string;
  boardBreakdownProfile: string;
  boardSmartTimeoutMs: number;
  boardSmartMaxTokens: number;
  boardQuestionsMax: number;
  boardBreakdownMaxCards: number;
  boardProposalOpenMax: number;
  boardProposalTtlDays: number;
  boardProgressMs: number;
  boardStuckMinutes: number;
  boardFitMinReviews: number;
  boardFitMinRate: number;
}

export function boardConfig(env: NodeJS.ProcessEnv): BoardConfig {
  const items = int(env, 'ACC_PROJECT_ITEM_LIMIT', 500);
  return {
    boardCardLimit: int(env, 'ACC_BOARD_CARD_LIMIT', items),
    boardTitleChars: int(env, 'ACC_BOARD_TITLE_CHARS', 200),
    boardDescriptionChars: int(env, 'ACC_BOARD_DESCRIPTION_CHARS', int(env, 'ACC_PROJECT_FIELD_CHARS', 4_000)),
    boardCommentChars: int(env, 'ACC_BOARD_COMMENT_CHARS', 2_000),
    boardCommentsMax: int(env, 'ACC_BOARD_COMMENTS_MAX', 200),
    boardCriterionChars: int(env, 'ACC_BOARD_CRITERION_CHARS', 300),
    boardLabelChars: int(env, 'ACC_BOARD_LABEL_CHARS', 40),
    boardLinkChars: int(env, 'ACC_BOARD_LINK_CHARS', 300),
    boardCriteriaMax: int(env, 'ACC_BOARD_CRITERIA_MAX', 30),
    boardLabelsMax: int(env, 'ACC_BOARD_LABELS_MAX', 10),
    boardBlockersMax: int(env, 'ACC_BOARD_BLOCKERS_MAX', 20),
    boardLinksMax: int(env, 'ACC_BOARD_LINKS_MAX', 20),
    boardPage: int(env, 'ACC_BOARD_PAGE', 100),
    boardActivityPage: int(env, 'ACC_BOARD_ACTIVITY_PAGE', 50),
    boardPositionStep: int(env, 'ACC_BOARD_POSITION_STEP', 1_000),
    boardPositionMinGap: int(env, 'ACC_BOARD_POSITION_MIN_GAP_MILLI', 1) / 1_000,
    boardKitTasksMax: int(env, 'ACC_BOARD_KIT_TASKS_MAX', 300),
    boardKitReasonChars: int(env, 'ACC_BOARD_KIT_REASON_CHARS', 400),
    boardKitAuto: flag(env, 'ACC_BOARD_KIT_AUTO', true),
    boardKitAutoMs: int(env, 'ACC_BOARD_KIT_AUTO_MS', 30_000),
    stagedGitRetries: int(env, 'ACC_STAGED_GIT_RETRIES', 4),
    stagedGitRetryMs: int(env, 'ACC_STAGED_GIT_RETRY_MS', 750),
    boardBranchPrefix: env.ACC_BOARD_BRANCH_PREFIX?.trim() || 'card',
    boardBranchSlugChars: int(env, 'ACC_BOARD_BRANCH_SLUG_CHARS', 40),
    boardStartAllMax: int(env, 'ACC_BOARD_START_ALL_MAX', 3),
    boardSmart: flag(env, 'ACC_BOARD_SMART', true),
    boardWriterProfile: env.ACC_BOARD_WRITER_PROFILE?.trim() ?? '',
    boardBreakdownProfile: env.ACC_BOARD_BREAKDOWN_PROFILE?.trim() ?? '',
    boardSmartTimeoutMs: int(env, 'ACC_BOARD_SMART_TIMEOUT_MS', 30_000),
    boardSmartMaxTokens: int(env, 'ACC_BOARD_SMART_MAX_TOKENS', 1_500),
    boardQuestionsMax: int(env, 'ACC_BOARD_QUESTIONS_MAX', 3),
    boardBreakdownMaxCards: int(env, 'ACC_BOARD_BREAKDOWN_MAX_CARDS', 12),
    boardProposalOpenMax: int(env, 'ACC_BOARD_PROPOSAL_OPEN_MAX', 10),
    boardProposalTtlDays: int(env, 'ACC_BOARD_PROPOSAL_TTL_DAYS', 14),
    boardProgressMs: int(env, 'ACC_BOARD_PROGRESS_MS', 3_000),
    boardStuckMinutes: int(env, 'ACC_BOARD_STUCK_MINUTES', 20),
    boardFitMinReviews: int(env, 'ACC_BOARD_FIT_MIN_REVIEWS', 5),
    boardFitMinRate: fraction(env, 'ACC_BOARD_FIT_MIN_RATE', 0.8),
  };
}
