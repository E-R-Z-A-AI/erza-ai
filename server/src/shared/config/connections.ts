import path from 'node:path';
import { int, type ConfigContext } from './parse.ts';

export interface ConnectionsConfig {
  connectionServicesDir: string;
  connectionSignInMs: number;
  connectionRefreshSkewMs: number;
  connectionTimeoutMs: number;
  connectionResponseChars: number;
  connectionPollMs: number;
  connectionPollMinMs: number;
  connectionPollBackoff: number;
  connectionPollMaxMs: number;
  connectionSeenIds: number;
  connectionPollPages: number;
  connectionSpecBytes: number;
  connectionSpecAliases: number;
  connectionNameChars: number;
  connectionValueChars: number;
  connectionDbMaxRows: number;
  connectionPresignSeconds: number;
  connectionRetryMax: number;
  connectionRetryBaseMs: number;
  connectionRetryMaxWaitMs: number;
  connectionLimiterQueue: number;
  connectionLimiterWaitMs: number;
  connectionActionPages: number;
  connectionActionItems: number;
  connectionSdkCallMs: number;
  connectionSdkSocketBytes: number;
  connectionSdkSockets: number;
  connectionSdkStreamItems: number;
  connectionSdkSendBytes: number;
  connectionSdkTlsUpgradeMs: number;
}

export function connectionsConfig(env: NodeJS.ProcessEnv, ctx: ConfigContext): ConnectionsConfig {
  return {
    connectionServicesDir: path.join(ctx.dataDir, 'connections', 'services'),
    connectionSignInMs: int(env, 'ACC_CONNECTION_SIGN_IN_MS', 600_000, 1_000),
    connectionRefreshSkewMs: int(env, 'ACC_CONNECTION_REFRESH_SKEW_MS', 60_000, 0),
    connectionTimeoutMs: int(env, 'ACC_CONNECTION_TIMEOUT_MS', 30_000, 100),
    connectionResponseChars: int(env, 'ACC_CONNECTION_RESPONSE_CHARS', 200_000, 100),
    connectionPollMs: int(env, 'ACC_CONNECTION_POLL_MS', 60_000, 100),
    connectionPollBackoff: int(env, 'ACC_CONNECTION_POLL_BACKOFF', 2, 1),
    connectionPollMinMs: int(env, 'ACC_CONNECTION_POLL_MIN_MS', 15_000, 100),
    connectionPollMaxMs: int(env, 'ACC_CONNECTION_POLL_MAX_MS', 3_600_000, 100),
    connectionSeenIds: int(env, 'ACC_CONNECTION_SEEN_IDS', 500, 10),
    connectionPollPages: int(env, 'ACC_CONNECTION_POLL_PAGES', 20, 1),
    connectionSpecBytes: int(env, 'ACC_CONNECTION_SPEC_BYTES', 5_000_000, 1_000),
    connectionSpecAliases: int(env, 'ACC_CONNECTION_SPEC_ALIASES', 20, 0),
    connectionNameChars: int(env, 'ACC_CONNECTION_NAME_CHARS', 80, 10),
    connectionValueChars: int(env, 'ACC_CONNECTION_VALUE_CHARS', 4_000, 10),
    connectionDbMaxRows: int(env, 'ACC_CONNECTION_DB_MAX_ROWS', 1_000, 1),
    connectionPresignSeconds: int(env, 'ACC_CONNECTION_PRESIGN_SECONDS', 900, 1),
    connectionRetryMax: int(env, 'ACC_CONNECTION_RETRY_MAX', 3, 0),
    connectionRetryBaseMs: int(env, 'ACC_CONNECTION_RETRY_BASE_MS', 500, 10),
    connectionRetryMaxWaitMs: int(env, 'ACC_CONNECTION_RETRY_MAX_WAIT_MS', 30_000, 100),
    connectionLimiterQueue: int(env, 'ACC_CONNECTION_LIMITER_QUEUE', 50, 1),
    connectionLimiterWaitMs: int(env, 'ACC_CONNECTION_LIMITER_WAIT_MS', 60_000, 100),
    connectionActionPages: int(env, 'ACC_CONNECTION_ACTION_PAGES', 10, 1),
    connectionActionItems: int(env, 'ACC_CONNECTION_ACTION_ITEMS', 1000, 1),
    connectionSdkCallMs: int(env, 'ACC_CONNECTION_SDK_CALL_MS', 60_000, 1000),
    connectionSdkSocketBytes: int(env, 'ACC_CONNECTION_SDK_SOCKET_BYTES', 2_000_000, 1000),
    connectionSdkSockets: int(env, 'ACC_CONNECTION_SDK_SOCKETS', 2, 1),
    connectionSdkStreamItems: int(env, 'ACC_CONNECTION_SDK_STREAM_ITEMS', 500, 1),
    connectionSdkSendBytes: int(env, 'ACC_CONNECTION_SDK_SEND_BYTES', 1_000_000, 1000),
    connectionSdkTlsUpgradeMs: int(env, 'ACC_CONNECTION_SDK_TLS_UPGRADE_MS', 15_000, 100),
  };
}
