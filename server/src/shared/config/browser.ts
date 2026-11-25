import path from 'node:path';
import { choice, flag, int, list, note, type ConfigContext } from './parse.ts';

// Each live browser's own folder, its cookies included: protected from agents' reads and writes.
export const browserLiveDirOf = (dataDir: string): string => path.join(dataDir, 'browser', 'live');

export const BROWSER_CHANNELS = ['chromium', 'msedge', 'chrome'] as const;
export type BrowserChannel = (typeof BROWSER_CHANNELS)[number];

export interface BrowserConfig {
  browserEnabled: boolean;
  browserChannel: BrowserChannel;
  browserBinariesDir: string;
  browserLiveDir: string;
  browserMaxSessions: number;
  browserMaxTotalSessions: number;
  browserMaxTabs: number;
  browserRefusalsShown: number;
  browserIdleMs: number;
  browserMaxLifetimeMs: number;
  browserSweepMs: number;
  browserLaunchTimeoutMs: number;
  browserActionTimeoutMs: number;
  browserNavTimeoutMs: number;
  browserViewport: { width: number; height: number };
  browserStreamQuality: number;
  browserStreamMaxWidth: number;
  browserSnapshotChars: number;
  browserInputMaxEvents: number;
  browserTextMaxChars: number;
  browserKeyMaxChars: number;
  browserReasonMaxChars: number;
  browserPayHosts: string[];
  browserPayWords: string[];
  browserLogRetentionDays: number;
  browserActionsPage: number;
  browserSsoHosts: string[];
  browserTrackerCookies: string[];
}

function viewport(env: NodeJS.ProcessEnv): { width: number; height: number } {
  note('ACC_BROWSER_VIEWPORT', 'text', '1280x800');
  const raw = env.ACC_BROWSER_VIEWPORT || '1280x800';
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(raw);
  if (!m) throw new Error(`ACC_BROWSER_VIEWPORT must be WIDTHxHEIGHT, such as 1280x800, got '${raw}'`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

export function browserConfig(env: NodeJS.ProcessEnv, ctx: ConfigContext): BrowserConfig {
  note('ACC_BROWSER_BINARIES_DIR', 'text', null);
  note('ACC_BROWSER_PAY_HOSTS', 'text', null);
  note('ACC_BROWSER_PAY_WORDS', 'text', null);
  note('ACC_BROWSER_SSO_HOSTS', 'text', null);
  note('ACC_BROWSER_TRACKER_COOKIES', 'text', null);
  const channel = choice(env, 'ACC_BROWSER_CHANNEL', BROWSER_CHANNELS, 'chromium');
  // Read on every platform so the settings list names it.
  const ssoHosts = list(env.ACC_BROWSER_SSO_HOSTS ?? 'login.microsoftonline.com,login.microsoft.com,login.live.com,login.windows.net,account.microsoft.com').map((h) => h.toLowerCase());
  return {
    browserEnabled: flag(env, 'ACC_BROWSER_ENABLED', false),
    browserChannel: channel,
    browserBinariesDir: env.ACC_BROWSER_BINARIES_DIR ?? '',
    browserLiveDir: browserLiveDirOf(ctx.dataDir),
    browserMaxSessions: int(env, 'ACC_BROWSER_MAX_SESSIONS', 3),
    browserMaxTotalSessions: int(env, 'ACC_BROWSER_MAX_TOTAL_SESSIONS', 6),
    browserMaxTabs: int(env, 'ACC_BROWSER_MAX_TABS', 8),
    browserRefusalsShown: int(env, 'ACC_BROWSER_REFUSALS_SHOWN', 3),
    browserIdleMs: int(env, 'ACC_BROWSER_IDLE_MS', 900_000, 1_000),
    browserMaxLifetimeMs: int(env, 'ACC_BROWSER_MAX_LIFETIME_MS', 14_400_000, 1_000),
    browserSweepMs: int(env, 'ACC_BROWSER_SWEEP_MS', 30_000, 100),
    browserLaunchTimeoutMs: int(env, 'ACC_BROWSER_LAUNCH_TIMEOUT_MS', 30_000, 1_000),
    browserActionTimeoutMs: int(env, 'ACC_BROWSER_ACTION_TIMEOUT_MS', 15_000, 100),
    browserNavTimeoutMs: int(env, 'ACC_BROWSER_NAV_TIMEOUT_MS', 30_000, 100),
    browserViewport: viewport(env),
    browserStreamQuality: int(env, 'ACC_BROWSER_STREAM_QUALITY', 60),
    browserStreamMaxWidth: int(env, 'ACC_BROWSER_STREAM_MAX_WIDTH', 1280, 100),
    browserSnapshotChars: int(env, 'ACC_BROWSER_SNAPSHOT_CHARS', 20_000, 100),
    browserInputMaxEvents: int(env, 'ACC_BROWSER_INPUT_MAX_EVENTS', 64),
    browserTextMaxChars: int(env, 'ACC_BROWSER_TEXT_MAX_CHARS', 10_000),
    browserKeyMaxChars: int(env, 'ACC_BROWSER_KEY_MAX_CHARS', 32),
    browserReasonMaxChars: int(env, 'ACC_BROWSER_REASON_MAX_CHARS', 500),
    browserPayHosts: list(env.ACC_BROWSER_PAY_HOSTS ?? 'stripe.com,stripe.network,paypal.com,paypalobjects.com,braintreegateway.com,adyen.com,checkout.com,squareup.com,razorpay.com,payfort.com,pay.google.com,apple-pay-gateway.apple.com,klarna.com,afterpay.com,tabby.ai,tamara.co,hyperpay.com,paytabs.com').map((h) => h.toLowerCase()),
    browserPayWords: list(env.ACC_BROWSER_PAY_WORDS ?? 'pay,pay now,buy,buy now,place order,checkout,check out,purchase,complete order,confirm order,confirm payment,subscribe,donate,ادفع,الدفع,دفع,شراء,اشتر,اشتري,إتمام الطلب,إتمام الشراء,تأكيد الطلب,تأكيد الدفع,اشترك,تبرع').map((w) => w.toLowerCase()),
    browserLogRetentionDays: int(env, 'ACC_BROWSER_LOG_RETENTION_DAYS', 30),
    browserActionsPage: int(env, 'ACC_BROWSER_ACTIONS_PAGE', 100),
    browserTrackerCookies: list(env.ACC_BROWSER_TRACKER_COOKIES ?? '_ga,_ga_*,_gid,_gat*,_gcl_*,_fbp,_fbc,_hj*,_clck,_clsk,_uetsid,_uetvid,consent*,*consent,cookieconsent*,CookieConsent*,OptanonConsent,OptanonAlertBoxClosed,euconsent*,cookie_banner*,cookie-banner*,cookies_accepted*'),
    // An installed Edge or Chrome on Windows may sign these in with the Windows account by itself: they count as signed in from the start.
    browserSsoHosts: process.platform === 'win32' && channel !== 'chromium' ? ssoHosts : [],
  };
}
