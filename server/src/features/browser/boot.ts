import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { Page, Route } from 'playwright-core';
import type { BrowserCloseReason } from '../../../../contracts/browser.ts';
import { NetGuard, startForwardProxy } from '../../shared/net-guard/index.ts';
import { under } from './classify.ts';
import { keepDownload } from './downloads.ts';
import { hostOf } from './inspect.ts';
import { isExtension, launch, newBrowserPid, overridden, resolvedChannel } from './launch.ts';
import type { StorageState } from './profiles.ts';
import type { BrowserDeps, LiveBrowser } from './sessions.ts';
import { neverRefusal } from './site-rules.ts';
import { adopt } from './tabs.ts';

export interface BootHost {
  d: BrowserDeps;
  pids(): number[];
  close(id: string, reason: BrowserCloseReason): Promise<void>;
  changed(b: LiveBrowser): void;
  screen(b: LiveBrowser, route: Route): Promise<void>;
}

// Proxy first, then Chromium through it, then the checks that it really goes through it; any failure leaves nothing running.
export async function bootBrowser(h: BootHost, b: LiveBrowser, refuse: (url: URL) => string | null, state: StorageState | null): Promise<void> {
  const c = h.d.config;
  const own = Object.values(os.networkInterfaces()).flatMap((list) => (list ?? []).map((i) => i.address));
  const guard = new NetGuard({ privateHosts: [...h.d.privateHosts(b.projectId)], dnsTimeoutMs: c.egressDnsTimeoutMs, refusedPorts: [c.port, c.runnerAdminPort, c.devPort, c.codeSandboxProxyPort], ownAddresses: own, loopbackNeedsPort: true });
  const erzaHosts = new Set([...c.remoteHosts, ...c.publicHosts].map((x) => x.toLowerCase().replace(/:\d+$/, '')));
  const canary = { host: `${randomUUID()}.erza-canary.invalid`, token: randomUUID() };
  b.proxy = await startForwardProxy({
    guard, canary,
    refuse: (url) => (erzaHosts.has(url.hostname.toLowerCase()) ? `${url.hostname} is ERZA's own address, which the browser never opens.` : neverRefusal(url.hostname, b.sites) ?? refuse(url)),
    onRefused: (host, why, listable) => {
      b.notes.push(`The browser was not let through to ${host}: ${why}`);
      b.refused.set(host.toLowerCase(), { why, listable });
      void h.d.log.append(b.id, { actor: 'app', kind: 'connect', class: 'refused', host, outcome: 'refused by the proxy' });
      h.d.audit({ actor: 'app', area: 'browser', action: 'browser connection refused', projectId: b.projectId, detail: `${b.id} · ${host}`, outcome: 'refused' });
    },
  });
  const known = new Set(h.pids());
  const files = c.browserDownloads ? h.d.files?.(b.projectId) ?? null : null;
  const channel = await resolvedChannel(c);
  const context = await launch(c, b.dir, b.proxy, { channel, ...(files ? { downloadsDir: path.join(b.dir, 'downloads') } : {}) });
  b.context = context;
  if (channel === 'chromium') for (const host of c.browserSsoHosts) b.authority.delete(host);
  b.pid = await newBrowserPid(known, c.browserLaunchTimeoutMs).catch(() => null);
  const bypass = await overridden(context, canary, c.browserNavTimeoutMs);
  if (bypass) throw new Error(bypass);
  if (state) await context.setStorageState(state);
  const on = { changed: () => h.changed(b), maxTabs: c.browserMaxTabs, navTimeoutMs: c.browserNavTimeoutMs, ...(files ? { download: keepDownload({ config: c, log: h.d.log, audit: h.d.audit, files }, b) } : {}) };
  // Every hop of a redirect is its own request here, so a sign-in round trip through a signed-in site is seen.
  context.on('request', (req) => { if (req.isNavigationRequest() && [...b.authority].some((d) => under(hostOf(req.url()), d))) b.viaAuthority = true; });
  // An extension that shows up later (a policy can force one in) would see every page outside ERZA's checks: the session ends.
  const extensionSeen = (url: string) => {
    if (!isExtension(url) || b.status === 'closed') return;
    h.d.audit({ actor: 'app', area: 'browser', action: 'browser closed', projectId: b.projectId, detail: `${b.id}: an extension started in the browser`, outcome: 'closed' });
    void h.close(b.id, 'crashed');
  };
  context.on('serviceworker', (w) => extensionSeen(w.url()));
  context.on('backgroundpage', (p) => extensionSeen(p.url()));
  const watchPage = (p: Page) => { extensionSeen(p.url()); p.on('framenavigated', (f) => extensionSeen(f.url())); };
  context.on('page', (p) => { watchPage(p); adopt(b, p, on); });
  for (const p of context.pages()) { watchPage(p); adopt(b, p, on); }
  if (!b.tabs.size) adopt(b, await context.newPage(), on);
  context.on('close', () => { if (b.status !== 'closed') void h.close(b.id, 'crashed'); });
  await context.route('**/*', (route) => h.screen(b, route));
  b.status = 'open';
  await h.d.log.update(b.id, { status: 'open', pid: b.pid });
}
