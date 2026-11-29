import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, LaunchOptions, BrowserContextOptions } from 'playwright-core';
import type { Config } from '../../shared/config.ts';

type Settings = Pick<Config, 'browserChannel' | 'browserBinariesDir' | 'browserViewport' | 'browserLaunchTimeoutMs' | 'browserNavTimeoutMs' | 'browserActionTimeoutMs' | 'browserEdgePaths' | 'browserEnvPass'>;
export interface ProxyLogin { server: string; username: string; password: string }
type Channel = Exclude<Settings['browserChannel'], 'auto'>;
// downloadsDir: inside the session's own folder; left out, every download is cancelled.
export interface LaunchExtra { channel?: Channel; downloadsDir?: string }

// Fixed here: no setting, tool input or page passes a flag, a profile path or a port to the browser.
export const FIXED_ARGS: readonly string[] = [
  '--disable-quic', '--disable-sync', '--disable-extensions', '--disable-component-update', '--disable-default-apps', '--no-first-run', '--no-default-browser-check',
  '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
];

// Written before the first start: WebRTC may not leave outside the proxy, and no site gets a device, a notification or saved passwords.
export const PREFERENCES = {
  webrtc: { ip_handling_policy: 'disable_non_proxied_udp', multiple_routes_enabled: false, nonproxied_udp_enabled: false },
  profile: { password_manager_enabled: false, default_content_setting_values: { geolocation: 2, media_stream_camera: 2, media_stream_mic: 2, notifications: 2, clipboard: 2, midi_sysex: 2, usb_guard: 2, serial_guard: 2, hid_guard: 2, bluetooth_guard: 2, automatic_downloads: 2, local_fonts: 2, window_placement: 2 } },
  credentials_enable_service: false,
  autofill: { profile_enabled: false, credit_card_enabled: false },
  download: { prompt_for_download: false },
};

const passes = (name: string, allow: readonly string[]) => allow.some((a) => (a.endsWith('*') ? name.toLowerCase().startsWith(a.slice(0, -1).toLowerCase()) : name.toLowerCase() === a.toLowerCase()));
export const browserEnv = (allow: readonly string[], from: NodeJS.ProcessEnv = process.env): Record<string, string> =>
  Object.fromEntries(Object.entries(from).filter((e): e is [string, string] => e[1] !== undefined && passes(e[0], allow)));

export function launchOptions(s: Settings, proxy: ProxyLogin, extra: LaunchExtra = {}): LaunchOptions & BrowserContextOptions {
  return {
    channel: extra.channel ?? (s.browserChannel === 'auto' ? 'chromium' : s.browserChannel), headless: true, chromiumSandbox: true, args: [...FIXED_ARGS], env: browserEnv(s.browserEnvPass),
    // <-loopback>: without it Chromium sends localhost, 127/8, 169.254/16 and fe80::/10 past the proxy.
    proxy: { server: proxy.server, username: proxy.username, password: proxy.password, bypass: '<-loopback>' },
    viewport: s.browserViewport, acceptDownloads: !!extra.downloadsDir, ...(extra.downloadsDir ? { downloadsPath: extra.downloadsDir } : {}), serviceWorkers: 'block', permissions: [], timeout: s.browserLaunchTimeoutMs,
  };
}

let playwright: Promise<typeof import('playwright-core')> | null = null;
const load = (s: Settings) => {
  if (s.browserBinariesDir && !process.env.PLAYWRIGHT_BROWSERS_PATH) process.env.PLAYWRIGHT_BROWSERS_PATH = s.browserBinariesDir;
  playwright ??= import('playwright-core');
  return playwright;
};

export interface BrowserProblem { text: string; detail: string }

// A path naming an unset %NAME% is left out.
const expand = (p: string): string | null => { let unset = false; const out = p.replace(/%([^%]+)%/g, (_, name: string) => { const v = process.env[name]; if (v === undefined) unset = true; return v ?? ''; }); return unset ? null : out; };
export const edgeFound = (s: Settings): boolean => s.browserEdgePaths.map(expand).some((p) => p !== null && fs.existsSync(p));
const bundledFound = async (s: Settings): Promise<boolean> => { try { return fs.existsSync((await load(s)).chromium.executablePath()); } catch { return false; } };

// auto: the downloaded Chrome for Testing in a checkout, the Edge that comes with Windows in the installed app.
export async function resolvedChannel(s: Settings): Promise<Channel> {
  if (s.browserChannel !== 'auto') return s.browserChannel;
  return !(await bundledFound(s)) && process.platform === 'win32' && edgeFound(s) ? 'msedge' : 'chromium';
}

// Why no browser can start, or null: the bundled build and Edge are looked for; an installed Chrome says so when it starts.
export async function browserProblem(s: Settings): Promise<BrowserProblem | null> {
  const channel = await resolvedChannel(s);
  if (channel === 'msedge') return process.platform !== 'win32' || edgeFound(s) ? null : { text: 'Microsoft Edge was not found on this computer, so the agent browser cannot start.', detail: 'Install Microsoft Edge, or download the agent browser with npx playwright-core install chromium and set ACC_BROWSER_CHANNEL=chromium.' };
  if (channel !== 'chromium') return null;
  try {
    const exe = (await load(s)).chromium.executablePath();
    return fs.existsSync(exe) ? null : {
      text: 'The browser the agent uses is not installed yet. Download it once on this computer, or switch the agent browser to Microsoft Edge.',
      detail: 'In the ERZA folder run npx playwright-core install chromium, then open a browser again. Or set ACC_BROWSER_CHANNEL=msedge in .env and restart ERZA.',
    };
  } catch (e) { return { text: 'The browser the agent uses could not be found on this computer.', detail: (e as Error).message }; }
}

export async function launch(s: Settings, dir: string, proxy: ProxyLogin, extra: LaunchExtra = {}): Promise<BrowserContext> {
  fs.mkdirSync(path.join(dir, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Default', 'Preferences'), JSON.stringify(PREFERENCES));
  const context = await (await load(s)).chromium.launchPersistentContext(dir, launchOptions(s, proxy, extra));
  context.setDefaultTimeout(s.browserActionTimeoutMs);
  context.setDefaultNavigationTimeout(s.browserNavTimeoutMs);
  return context;
}

export const isExtension = (url: string): boolean => /^[a-z-]*extension:\/\//i.test(url);

// After start, before any page: the browser must reach the canary only the proxy answers, and run no extension.
// A policy that sets its own proxy or forces extensions would bypass ERZA's checks, so the session does not start.
export async function overridden(context: BrowserContext, canary: { host: string; token: string }, timeoutMs: number): Promise<string | null> {
  const page = context.pages()[0] ?? await context.newPage();
  const body = await page.goto(`http://${canary.host}/`, { timeout: timeoutMs }).then((r) => r?.text() ?? '', () => '');
  await page.goto('about:blank').catch(() => {});
  if (body !== canary.token) return "This browser does not send its traffic through ERZA (a system or enterprise policy may set its own proxy), so it would bypass ERZA's checks.";
  const extension = [...context.serviceWorkers(), ...context.backgroundPages()].map((w) => w.url()).find(isExtension);
  return extension ? "An extension is forced into this browser (by a system or enterprise policy), so it would see every page outside ERZA's checks." : null;
}

const BROWSER_NAMES = /^(chrome|msedge|chromium|headless_shell|google chrome for testing)(\.exe)?$/i;

const table = (timeoutMs: number): Promise<{ pid: number; ppid: number; name: string; startedMs: number | null }[]> => new Promise((resolve) => {
  const win = process.platform === 'win32';
  const [cmd, args] = win
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)|$(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') })\" }"]]
    : ['ps', ['-A', '-o', 'pid=,ppid=,etimes=,comm=']];
  execFile(cmd, args as string[], { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
    if (error) return resolve([]);
    const now = Date.now();
    resolve(stdout.split('\n').map((l) => l.trim()).filter(Boolean).flatMap((l) => {
      if (win) {
        const [pid, ppid, name, at] = l.split('|');
        const started = at ? Date.parse(at) : Number.NaN;
        return [{ pid: Number(pid), ppid: Number(ppid), name: name ?? '', startedMs: Number.isFinite(started) ? started : null }];
      }
      const m = /^(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(l);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), name: path.basename(m[4]!), startedMs: now - Number(m[3]) * 1000 }] : [];
    }));
  });
});

// The browser this server started last: launches are one at a time, so it is the one child not already known.
export async function newBrowserPid(known: ReadonlySet<number>, timeoutMs: number): Promise<number | null> {
  const mine = (await table(timeoutMs)).filter((p) => p.ppid === process.pid && BROWSER_NAMES.test(p.name) && !known.has(p.pid));
  return mine.length === 1 ? mine[0]!.pid : null;
}

// Only a browser process that started with the session: a reused id after a restart is someone else's process.
export async function leftoverBrowser(pid: number, createdAt: string, windowMs: number, timeoutMs: number): Promise<boolean> {
  const p = (await table(timeoutMs)).find((x) => x.pid === pid);
  if (!p || !BROWSER_NAMES.test(p.name) || p.startedMs === null) return false;
  const created = Date.parse(createdAt);
  return p.startedMs >= created - windowMs && p.startedMs <= created + windowMs;
}
