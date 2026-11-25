import { choice, flag, int, list } from './parse.ts';

export const NOTICE_KINDS = ['session', 'board', 'workflow'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export const CHANNEL_LANGS = ['en', 'ar'] as const;
export type ChannelLang = (typeof CHANNEL_LANGS)[number];
// What a chat may approve only after the person turned it on at the computer.
export const GUARDED_KINDS = ['delete', 'send', 'pay', 'run-code'] as const;
export type GuardedKind = (typeof GUARDED_KINDS)[number];

export interface ApprovalChannelsConfig {
  approvalChannelsOn: boolean;
  approvalChannelsOffWorkflows: string[];
  approvalChannelApiUrl: string;
  approvalChannelPollPauseMs: number;
  approvalChannelPollSeconds: number;
  approvalChannelIdleWaitMs: number;
  approvalChannelApiTimeoutMs: number;
  approvalChannelTokenMaxMs: number;
  approvalChannelConfirmMs: number;
  approvalChannelPairMs: number;
  approvalChannelMaxPending: number;
  approvalChannelRatePerMin: number;
  approvalChannelRateBurst: number;
  approvalChannelPairTries: number;
  approvalChannelTextChars: number;
  approvalChannelSendData: boolean;
  approvalChannelRefusedAuditMs: number;
  approvalChannelWorkflowPerMin: number;
  approvalChannelBackoffMaxMs: number;
  approvalRemindBeforeMs: number;
  approvalRemindCheckMs: number;
  approvalChannelSessions: boolean;
  approvalChannelNoticeKinds: NoticeKind[];
  approvalChannelNoticesPerHour: number;
  approvalChannelOffProjects: string[];
  approvalChannelLang: ChannelLang;
  approvalChannelHelpEveryMs: number;
  approvalChannelAllow: Record<GuardedKind, boolean>;
}

const trimmed = (url: string) => url.replace(/\/+$/, '');

function apiUrl(env: NodeJS.ProcessEnv): string {
  const url = trimmed(env.ACC_APPROVAL_CHANNEL_API_URL || 'https://api.telegram.org');
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error(`ACC_APPROVAL_CHANNEL_API_URL must be an address, got '${url}'`); }
  if (parsed.protocol !== 'https:' && !list(env.ACC_EGRESS_PRIVATE_HOSTS).map((h) => h.toLowerCase()).includes(parsed.hostname.toLowerCase())) {
    throw new Error('ACC_APPROVAL_CHANNEL_API_URL must use https, unless its host is listed in ACC_EGRESS_PRIVATE_HOSTS.');
  }
  return url;
}

function noticeKinds(env: NodeJS.ProcessEnv): NoticeKind[] {
  const raw = env.ACC_APPROVAL_CHANNEL_NOTICE_KINDS === undefined ? [...NOTICE_KINDS] : list(env.ACC_APPROVAL_CHANNEL_NOTICE_KINDS);
  const bad = raw.filter((k) => !(NOTICE_KINDS as readonly string[]).includes(k));
  if (bad.length) throw new Error(`ACC_APPROVAL_CHANNEL_NOTICE_KINDS takes ${NOTICE_KINDS.join(', ')}, got '${bad.join(', ')}'`);
  return raw as NoticeKind[];
}

export function approvalChannelsConfig(env: NodeJS.ProcessEnv): ApprovalChannelsConfig {
  return {
    approvalChannelsOn: flag(env, 'ACC_APPROVAL_CHANNELS', true),
    approvalChannelsOffWorkflows: list(env.ACC_APPROVAL_CHANNEL_OFF_WORKFLOWS),
    approvalChannelApiUrl: apiUrl(env),
    approvalChannelPollPauseMs: int(env, 'ACC_APPROVAL_CHANNEL_POLL_PAUSE_MS', 1000, 100),
    approvalChannelIdleWaitMs: int(env, 'ACC_APPROVAL_CHANNEL_IDLE_WAIT_MS', 60_000, 1000),
    approvalChannelPollSeconds: int(env, 'ACC_APPROVAL_CHANNEL_POLL_SECONDS', 25, 0),
    approvalChannelApiTimeoutMs: int(env, 'ACC_APPROVAL_CHANNEL_API_TIMEOUT_MS', 10_000, 1000),
    approvalChannelTokenMaxMs: int(env, 'ACC_APPROVAL_CHANNEL_TOKEN_MAX_MS', 86_400_000, 1000),
    approvalChannelConfirmMs: int(env, 'ACC_APPROVAL_CHANNEL_CONFIRM_MS', 300_000, 1000),
    approvalChannelPairMs: int(env, 'ACC_APPROVAL_CHANNEL_PAIR_MS', 600_000, 1000),
    approvalChannelMaxPending: int(env, 'ACC_APPROVAL_CHANNEL_MAX_PENDING', 50),
    approvalChannelRatePerMin: int(env, 'ACC_APPROVAL_CHANNEL_RATE_PER_MIN', 30),
    approvalChannelRateBurst: int(env, 'ACC_APPROVAL_CHANNEL_RATE_BURST', 10),
    approvalChannelPairTries: int(env, 'ACC_APPROVAL_CHANNEL_PAIR_TRIES', 5),
    approvalChannelTextChars: int(env, 'ACC_APPROVAL_CHANNEL_TEXT_CHARS', 1500, 100),
    approvalChannelSendData: flag(env, 'ACC_APPROVAL_CHANNEL_SEND_DATA', false),
    approvalChannelRefusedAuditMs: int(env, 'ACC_APPROVAL_CHANNEL_REFUSED_AUDIT_MS', 60_000, 0),
    approvalChannelWorkflowPerMin: int(env, 'ACC_APPROVAL_CHANNEL_WORKFLOW_PER_MIN', 6),
    approvalChannelBackoffMaxMs: int(env, 'ACC_APPROVAL_CHANNEL_BACKOFF_MAX_MS', 60_000, 1000),
    approvalRemindBeforeMs: int(env, 'ACC_APPROVAL_REMIND_BEFORE_MS', 120_000, 0),
    approvalRemindCheckMs: int(env, 'ACC_APPROVAL_REMIND_CHECK_MS', 30_000, 1000),
    approvalChannelSessions: flag(env, 'ACC_APPROVAL_CHANNEL_SESSIONS', true),
    approvalChannelNoticeKinds: noticeKinds(env),
    approvalChannelNoticesPerHour: int(env, 'ACC_APPROVAL_CHANNEL_NOTICES_PER_HOUR', 12, 0),
    approvalChannelOffProjects: list(env.ACC_APPROVAL_CHANNEL_OFF_PROJECTS),
    approvalChannelLang: choice(env, 'ACC_APPROVAL_CHANNEL_LANG', CHANNEL_LANGS, 'en'),
    approvalChannelHelpEveryMs: int(env, 'ACC_APPROVAL_CHANNEL_HELP_EVERY_MS', 600_000, 0),
    approvalChannelAllow: {
      delete: flag(env, 'ACC_APPROVAL_CHANNEL_ALLOW_DELETE', false),
      send: flag(env, 'ACC_APPROVAL_CHANNEL_ALLOW_SEND', false),
      pay: flag(env, 'ACC_APPROVAL_CHANNEL_ALLOW_PAY', false),
      'run-code': flag(env, 'ACC_APPROVAL_CHANNEL_ALLOW_RUN_CODE', false),
    },
  };
}
