import fs from 'node:fs';

export const RUNNER_LIMITS = {
  RUNNER_MAX_BODY_BYTES: { fallback: 1_000_000, about: 'largest request body serve accepts, in bytes' },
  RUNNER_BODY_TIMEOUT_MS: { fallback: 10_000, about: 'time serve waits for a whole request body, in milliseconds' },
  RUNNER_RATE_LIMIT: { fallback: 60, about: 'requests one address may make per window' },
  RUNNER_RATE_WINDOW_MS: { fallback: 60_000, about: 'length of the rate window, in milliseconds' },
  RUNNER_WEBHOOK_WINDOW_MS: { fallback: 300_000, about: 'how far the time of a signed call may be from now, in milliseconds' },
} as const;

export const RUNNER_CHAT_SETTINGS = {
  RUNNER_ALLOWED_ORIGINS: { fallback: '', about: 'browser origins that may open a chat session, comma separated; empty means servers only' },
  RUNNER_SESSION_TTL_MS: { fallback: 86_400_000, about: 'how long a browser session token lasts, in milliseconds' },
  RUNNER_CHAT_MESSAGE_CHARS: { fallback: 2_000, about: 'longest chat message, in characters' },
  RUNNER_CHAT_WAIT_MS: { fallback: 120_000, about: 'how long a chat call waits for the reply, in milliseconds' },
  RUNNER_RATE_ADDRESS_PER_MINUTE: { fallback: 20, about: 'chat requests one address may make per minute' },
  RUNNER_RATE_CONVERSATION_PER_MINUTE: { fallback: 6, about: 'messages one conversation may take per minute' },
  RUNNER_NEW_CONVERSATIONS_PER_HOUR: { fallback: 10, about: 'new conversations one address may start per hour' },
  RUNNER_MAX_CONCURRENT_RUNS: { fallback: 8, about: 'chat messages answered at the same time' },
  RUNNER_DAILY_MAX_MESSAGES: { fallback: 2_000, about: 'chat messages answered per day, which bounds the model bill' },
  RUNNER_DAILY_MAX_TOKENS: { fallback: 2_000_000, about: 'model tokens used per day, which bounds the model bill' },
  RUNNER_TRUSTED_PROXIES: { fallback: 0, about: 'proxy hops to trust in X-Forwarded-For' },
  RUNNER_CONVERSATION_RETENTION_DAYS: { fallback: 30, about: 'days an ended conversation is kept; 0 deletes it at its end' },
  RUNNER_SWEEP_MS: { fallback: 60_000, about: 'how often waiting conversations expire and old ones are deleted, in milliseconds' },
  RUNNER_ADMIN_HOST: { fallback: '127.0.0.1', about: 'address the admin listener binds to' },
  RUNNER_ADMIN_PORT: { fallback: 4591, about: 'port of the admin listener' },
  RUNNER_ADMIN_TOKEN_MIN: { fallback: 32, about: 'shortest RUNNER_ADMIN_TOKEN serve starts with, in characters' },
  RUNNER_TELEMETRY: { fallback: 'off', about: 'off, or aggregate to serve daily counts at GET /usage' },
  RUNNER_SSE_KEEPALIVE_MS: { fallback: 15_000, about: 'interval of the comment line on an open event stream, in milliseconds' },
  RUNNER_EGRESS_EXTRA_HOSTS: { fallback: '', about: 'hosts added to the bundle egress list, comma separated' },
  RUNNER_LOG_CONTENT: { fallback: 'false', about: 'true puts message text in the logs; leave it false' },
} as const;

export const RUNNER_TELEGRAM_SETTINGS = {
  RUNNER_TELEGRAM_API_URL: { fallback: 'https://api.telegram.org', about: 'Bot API address; https unless a literal local address' },
  RUNNER_TELEGRAM_POLL_SECONDS: { fallback: 25, about: 'seconds one long poll for news waits' },
  RUNNER_TELEGRAM_POLL_PAUSE_MS: { fallback: 1_000, about: 'pause between two polls, in milliseconds' },
  RUNNER_TELEGRAM_BACKOFF_MAX_MS: { fallback: 60_000, about: 'longest wait after a failed poll, in milliseconds' },
  RUNNER_TELEGRAM_API_TIMEOUT_MS: { fallback: 10_000, about: 'time one Bot API call may take, in milliseconds' },
  RUNNER_TELEGRAM_PART_CHARS: { fallback: 3_500, about: 'longest part of a split reply, in characters (the service limit is 4096)' },
  RUNNER_TELEGRAM_MAX_PARTS: { fallback: 4, about: 'most parts one reply is split into' },
  RUNNER_TELEGRAM_CHAT_GAP_MS: { fallback: 1_000, about: 'least time between two messages to one chat, in milliseconds' },
  RUNNER_TELEGRAM_NOTICE_GAP_MS: { fallback: 60_000, about: 'least time between two fixed lines to one chat, in milliseconds' },
  RUNNER_TELEGRAM_NEW_CHATS_PER_HOUR: { fallback: 200, about: 'new conversations served per hour across all Telegram chats' },
  RUNNER_TELEGRAM_STAFF_IDS: { fallback: '', about: 'Telegram user ids allowed as staff, comma separated; empty means every member of the paired group' },
  RUNNER_STAFF_PAIR_MS: { fallback: 600_000, about: 'life of a staff pairing code, in milliseconds' },
  RUNNER_STAFF_PAIR_TRIES: { fallback: 5, about: 'wrong tries that cancel a staff pairing code' },
  RUNNER_HANDOFF_TIMEOUT_MS: { fallback: 600_000, about: 'wait for a person to take a handoff when the step sets none, in milliseconds' },
  RUNNER_HANDOFF_IDLE_MS: { fallback: 1_800_000, about: 'silence after Take that ends a handoff, in milliseconds' },
  RUNNER_HANDOFF_MAX_OPEN: { fallback: 5, about: 'handoffs open at the same time' },
  RUNNER_HANDOFF_PER_CHAT_PER_DAY: { fallback: 3, about: 'handoffs one chat may ask for per day' },
  RUNNER_HANDOFF_CONTEXT_TURNS: { fallback: 10, about: 'turns of the conversation shown to staff' },
  RUNNER_HANDOFF_MESSAGE_CHARS: { fallback: 2_000, about: 'longest message relayed between a visitor and staff, in characters' },
  RUNNER_HANDOFF_RELAY_PER_MINUTE: { fallback: 10, about: 'visitor messages relayed to the staff group per handoff per minute' },
  RUNNER_HANDOFF_SHOW_NAME: { fallback: 'false', about: 'true shows the first name of the visitor to staff' },
} as const;

// The service refuses a longer message.
const TELEGRAM_TEXT_MAX = 4_096;

import type { ExpressionLimits } from '../expression/functions.ts';
import type { ModelPolicy } from '../agent/fallback.ts';

export interface RunnerConfig {
  stepLimit: number;
  stepTimeoutMs: number;
  expressionSteps: number;
  expressionChars: number;
  expressionLimits: ExpressionLimits;
  errorChars: number;
  modelMaxTokens: number;
  modelPolicy: ModelPolicy;
  host: string;
  port: number;
  stateDir: string | null;
  httpToken: string | null;
  maxBodyBytes: number;
  bodyTimeoutMs: number;
  rateLimit: number;
  rateWindowMs: number;
  webhookWindowMs: number;
  runtimeCommands: Record<string, string>;
  trustedKeys: string[];
  deployment: string | null;
  allowedOrigins: string[];
  sessionSecret: string | null;
  sessionTtlMs: number;
  messageChars: number;
  chatWaitMs: number;
  ratePerAddress: number;
  ratePerConversation: number;
  newConversationsPerHour: number;
  maxConcurrentRuns: number;
  dailyMaxMessages: number;
  dailyMaxTokens: number;
  trustedProxies: number;
  retentionDays: number;
  sweepMs: number;
  adminHost: string;
  adminPort: number;
  adminToken: string | null;
  adminTokenMin: number;
  telemetry: 'off' | 'aggregate';
  usageToken: string | null;
  sseKeepaliveMs: number;
  egressExtraHosts: string[];
  logContent: boolean;
  telegram: TelegramConfig;
}

export interface TelegramConfig {
  token: string | null;
  apiUrl: string;
  pollSeconds: number;
  pollPauseMs: number;
  backoffMaxMs: number;
  apiTimeoutMs: number;
  partChars: number;
  maxParts: number;
  chatGapMs: number;
  noticeGapMs: number;
  newChatsPerHour: number;
  staffIds: number[];
  pairMs: number;
  pairTries: number;
  handoffTimeoutMs: number;
  handoffIdleMs: number;
  handoffMaxOpen: number;
  handoffPerChatPerDay: number;
  handoffContextTurns: number;
  handoffMessageChars: number;
  handoffRelayPerMinute: number;
  handoffShowName: boolean;
}

const int = (env: NodeJS.ProcessEnv, name: string, fallback: number, min = 1): number => {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be a whole number of at least ${min}.`);
  return n;
};

const list = (raw: string | undefined): string[] => (raw ?? '').split(/[,\s]+/).filter(Boolean);
const S = RUNNER_CHAT_SETTINGS;
const T = RUNNER_TELEGRAM_SETTINGS;

function tokenOf(env: NodeJS.ProcessEnv): string | null {
  if (env.RUNNER_TELEGRAM_BOT_TOKEN) return env.RUNNER_TELEGRAM_BOT_TOKEN;
  const file = env.RUNNER_TELEGRAM_BOT_TOKEN_FILE;
  if (!file) return null;
  try { return fs.readFileSync(file, 'utf8').trim() || null; } catch { throw new Error('RUNNER_TELEGRAM_BOT_TOKEN_FILE names a file that cannot be read.'); }
}

function telegramConfig(env: NodeJS.ProcessEnv): TelegramConfig {
  const staffIds = list(env.RUNNER_TELEGRAM_STAFF_IDS ?? T.RUNNER_TELEGRAM_STAFF_IDS.fallback).map(Number);
  if (staffIds.some((n) => !Number.isSafeInteger(n))) throw new Error('RUNNER_TELEGRAM_STAFF_IDS must be Telegram user ids, comma separated.');
  const partChars = int(env, 'RUNNER_TELEGRAM_PART_CHARS', T.RUNNER_TELEGRAM_PART_CHARS.fallback);
  if (partChars > TELEGRAM_TEXT_MAX) throw new Error(`RUNNER_TELEGRAM_PART_CHARS must be at most ${TELEGRAM_TEXT_MAX}.`);
  return {
    token: tokenOf(env),
    apiUrl: (env.RUNNER_TELEGRAM_API_URL || T.RUNNER_TELEGRAM_API_URL.fallback).replace(/\/+$/, ''),
    pollSeconds: int(env, 'RUNNER_TELEGRAM_POLL_SECONDS', T.RUNNER_TELEGRAM_POLL_SECONDS.fallback, 0),
    pollPauseMs: int(env, 'RUNNER_TELEGRAM_POLL_PAUSE_MS', T.RUNNER_TELEGRAM_POLL_PAUSE_MS.fallback),
    backoffMaxMs: int(env, 'RUNNER_TELEGRAM_BACKOFF_MAX_MS', T.RUNNER_TELEGRAM_BACKOFF_MAX_MS.fallback),
    apiTimeoutMs: int(env, 'RUNNER_TELEGRAM_API_TIMEOUT_MS', T.RUNNER_TELEGRAM_API_TIMEOUT_MS.fallback),
    partChars,
    maxParts: int(env, 'RUNNER_TELEGRAM_MAX_PARTS', T.RUNNER_TELEGRAM_MAX_PARTS.fallback),
    chatGapMs: int(env, 'RUNNER_TELEGRAM_CHAT_GAP_MS', T.RUNNER_TELEGRAM_CHAT_GAP_MS.fallback, 0),
    noticeGapMs: int(env, 'RUNNER_TELEGRAM_NOTICE_GAP_MS', T.RUNNER_TELEGRAM_NOTICE_GAP_MS.fallback, 0),
    newChatsPerHour: int(env, 'RUNNER_TELEGRAM_NEW_CHATS_PER_HOUR', T.RUNNER_TELEGRAM_NEW_CHATS_PER_HOUR.fallback),
    staffIds,
    pairMs: int(env, 'RUNNER_STAFF_PAIR_MS', T.RUNNER_STAFF_PAIR_MS.fallback),
    pairTries: int(env, 'RUNNER_STAFF_PAIR_TRIES', T.RUNNER_STAFF_PAIR_TRIES.fallback),
    handoffTimeoutMs: int(env, 'RUNNER_HANDOFF_TIMEOUT_MS', T.RUNNER_HANDOFF_TIMEOUT_MS.fallback),
    handoffIdleMs: int(env, 'RUNNER_HANDOFF_IDLE_MS', T.RUNNER_HANDOFF_IDLE_MS.fallback),
    handoffMaxOpen: int(env, 'RUNNER_HANDOFF_MAX_OPEN', T.RUNNER_HANDOFF_MAX_OPEN.fallback),
    handoffPerChatPerDay: int(env, 'RUNNER_HANDOFF_PER_CHAT_PER_DAY', T.RUNNER_HANDOFF_PER_CHAT_PER_DAY.fallback),
    handoffContextTurns: int(env, 'RUNNER_HANDOFF_CONTEXT_TURNS', T.RUNNER_HANDOFF_CONTEXT_TURNS.fallback, 0),
    handoffMessageChars: int(env, 'RUNNER_HANDOFF_MESSAGE_CHARS', T.RUNNER_HANDOFF_MESSAGE_CHARS.fallback),
    handoffRelayPerMinute: int(env, 'RUNNER_HANDOFF_RELAY_PER_MINUTE', T.RUNNER_HANDOFF_RELAY_PER_MINUTE.fallback),
    handoffShowName: (env.RUNNER_HANDOFF_SHOW_NAME ?? T.RUNNER_HANDOFF_SHOW_NAME.fallback) === 'true',
  };
}

export function runnerConfig(env: NodeJS.ProcessEnv): RunnerConfig {
  return {
    stepLimit: int(env, 'RUNNER_STEP_LIMIT', 1_000),
    stepTimeoutMs: int(env, 'RUNNER_STEP_TIMEOUT_MS', 1_800_000),
    expressionSteps: int(env, 'RUNNER_EXPRESSION_STEPS', 10_000),
    expressionChars: int(env, 'RUNNER_EXPRESSION_CHARS', 2_000),
    expressionLimits: {
      valueChars: int(env, 'RUNNER_EXPRESSION_VALUE_CHARS', 100_000),
      listItems: int(env, 'RUNNER_EXPRESSION_LIST_ITEMS', 10_000),
      regexChars: int(env, 'RUNNER_EXPRESSION_REGEX_CHARS', 200),
      regexStates: int(env, 'RUNNER_EXPRESSION_REGEX_STATES', 500),
      jsonDepth: int(env, 'RUNNER_EXPRESSION_JSON_DEPTH', 32),
    },
    errorChars: int(env, 'RUNNER_ERROR_CHARS', 500),
    modelMaxTokens: int(env, 'RUNNER_MODEL_MAX_TOKENS', 4_096),
    modelPolicy: {
      repairPrompt: env.RUNNER_MODEL_REPAIR_PROMPT || 'Your answer does not match the required format: {reason} Answer again with only the corrected JSON.',
      fallbackMax: int(env, 'RUNNER_MODEL_FALLBACK_MAX', 5),
      fallbackStatus: env.RUNNER_MODEL_FALLBACK_STATUS || '408,429,500-599',
      reasonChars: int(env, 'RUNNER_ATTEMPT_REASON_CHARS', 200),
    },
    host: env.RUNNER_HOST || '127.0.0.1',
    port: int(env, 'RUNNER_PORT', 4590),
    stateDir: env.RUNNER_STATE_DIR || null,
    httpToken: env.RUNNER_HTTP_TOKEN || null,
    maxBodyBytes: int(env, 'RUNNER_MAX_BODY_BYTES', RUNNER_LIMITS.RUNNER_MAX_BODY_BYTES.fallback),
    bodyTimeoutMs: int(env, 'RUNNER_BODY_TIMEOUT_MS', RUNNER_LIMITS.RUNNER_BODY_TIMEOUT_MS.fallback),
    rateLimit: int(env, 'RUNNER_RATE_LIMIT', RUNNER_LIMITS.RUNNER_RATE_LIMIT.fallback),
    rateWindowMs: int(env, 'RUNNER_RATE_WINDOW_MS', RUNNER_LIMITS.RUNNER_RATE_WINDOW_MS.fallback),
    webhookWindowMs: int(env, 'RUNNER_WEBHOOK_WINDOW_MS', RUNNER_LIMITS.RUNNER_WEBHOOK_WINDOW_MS.fallback),
    runtimeCommands: { 'claude-code': 'claude', codex: 'codex' },
    trustedKeys: list(env.RUNNER_TRUSTED_KEYS),
    deployment: env.RUNNER_DEPLOYMENT || null,
    allowedOrigins: list(env.RUNNER_ALLOWED_ORIGINS ?? S.RUNNER_ALLOWED_ORIGINS.fallback),
    sessionSecret: env.RUNNER_SESSION_SECRET || null,
    sessionTtlMs: int(env, 'RUNNER_SESSION_TTL_MS', S.RUNNER_SESSION_TTL_MS.fallback),
    messageChars: int(env, 'RUNNER_CHAT_MESSAGE_CHARS', S.RUNNER_CHAT_MESSAGE_CHARS.fallback),
    chatWaitMs: int(env, 'RUNNER_CHAT_WAIT_MS', S.RUNNER_CHAT_WAIT_MS.fallback),
    ratePerAddress: int(env, 'RUNNER_RATE_ADDRESS_PER_MINUTE', S.RUNNER_RATE_ADDRESS_PER_MINUTE.fallback),
    ratePerConversation: int(env, 'RUNNER_RATE_CONVERSATION_PER_MINUTE', S.RUNNER_RATE_CONVERSATION_PER_MINUTE.fallback),
    newConversationsPerHour: int(env, 'RUNNER_NEW_CONVERSATIONS_PER_HOUR', S.RUNNER_NEW_CONVERSATIONS_PER_HOUR.fallback),
    maxConcurrentRuns: int(env, 'RUNNER_MAX_CONCURRENT_RUNS', S.RUNNER_MAX_CONCURRENT_RUNS.fallback),
    dailyMaxMessages: int(env, 'RUNNER_DAILY_MAX_MESSAGES', S.RUNNER_DAILY_MAX_MESSAGES.fallback),
    dailyMaxTokens: int(env, 'RUNNER_DAILY_MAX_TOKENS', S.RUNNER_DAILY_MAX_TOKENS.fallback),
    trustedProxies: int(env, 'RUNNER_TRUSTED_PROXIES', S.RUNNER_TRUSTED_PROXIES.fallback, 0),
    retentionDays: int(env, 'RUNNER_CONVERSATION_RETENTION_DAYS', S.RUNNER_CONVERSATION_RETENTION_DAYS.fallback, 0),
    sweepMs: int(env, 'RUNNER_SWEEP_MS', S.RUNNER_SWEEP_MS.fallback, 10),
    adminHost: env.RUNNER_ADMIN_HOST || S.RUNNER_ADMIN_HOST.fallback,
    adminPort: int(env, 'RUNNER_ADMIN_PORT', S.RUNNER_ADMIN_PORT.fallback),
    adminToken: env.RUNNER_ADMIN_TOKEN || null,
    adminTokenMin: int(env, 'RUNNER_ADMIN_TOKEN_MIN', S.RUNNER_ADMIN_TOKEN_MIN.fallback, 1),
    telemetry: env.RUNNER_TELEMETRY === 'aggregate' ? 'aggregate' : 'off',
    usageToken: env.RUNNER_USAGE_TOKEN || null,
    sseKeepaliveMs: int(env, 'RUNNER_SSE_KEEPALIVE_MS', S.RUNNER_SSE_KEEPALIVE_MS.fallback),
    egressExtraHosts: list(env.RUNNER_EGRESS_EXTRA_HOSTS),
    logContent: (env.RUNNER_LOG_CONTENT ?? S.RUNNER_LOG_CONTENT.fallback) === 'true',
    telegram: telegramConfig(env),
  };
}
