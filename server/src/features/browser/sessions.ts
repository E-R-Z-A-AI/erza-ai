import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserContext, Page, Route } from 'playwright-core';
import { ERZA_BROWSER_ASK } from '../../../../contracts/agent-tools.ts';
import type { BrowserCloseReason, BrowserPending, BrowserSessionView, BrowserStatus, BrowserStreamEvent } from '../../../../contracts/browser.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { NetGuard, startForwardProxy, type ForwardProxy } from '../../shared/net-guard/index.ts';
import { killTree } from '../../shared/process.ts';
import type { BrowserLog } from './action-log.ts';
import { crossSiteWrite, under } from './classify.ts';
import { Controller } from './controller.ts';
import { hostOf } from './inspect.ts';
import { browserProblem, type BrowserProblem, isExtension, launch, leftoverBrowser, newBrowserPid, overridden } from './launch.ts';
import { adopt, goTo, listTabs, type Tab, type TabHost } from './tabs.ts';

export interface BrowserOwner { kind: 'session' | 'run' | 'person'; id: string }
export interface AskResult { approvalId: string | null; decision: Promise<{ allow: boolean; reason: string; scope?: 'once' | 'session' }> }

export interface BrowserDeps {
  config: Config;
  log: BrowserLog;
  audit: Audit;
  changed: (projectId: string, sessionId: string) => void;
  // The names a project opened on this computer.
  privateHosts: (projectId: string) => readonly string[];
  // The project's policy when the browser starts: why it may not browse at all, and its refusal of a host by name.
  policy: (projectId: string) => Promise<{ refusal: string | null; refuse: (url: URL) => string | null }>;
  // Puts a question to the person who owns the browser; a browser with nobody to ask is refused.
  ask: (owner: BrowserOwner, summary: string, signal: AbortSignal, grant?: { covers: string; keys: string[] }, preview?: string) => AskResult;
}

export interface LiveBrowser extends TabHost {
  id: string;
  projectId: string;
  owner: BrowserOwner;
  createdAt: string;
  expiresAt: string;
  lastActive: number;
  status: BrowserStatus;
  closeReason?: BrowserCloseReason;
  context: BrowserContext | null;
  proxy: ForwardProxy | null;
  pid: number | null;
  dir: string;
  control: Controller;
  authority: Set<string>;
  // Hosts the proxy would not let the browser reach, with why.
  refused: Map<string, { why: string; listable: boolean }>;
  allowed: Set<string>;
  pending: (BrowserPending & { abort: AbortController }) | null;
  watchers: Set<(e: BrowserStreamEvent) => void>;
  // Set while the person drives: cookies and localStorage by domain when they took over, sites where they typed a password, events sent.
  handoff: { cookies: Map<string, string>; storage: Map<string, string>; secretHosts: Set<string>; events: number; hosts: Set<string> } | null;
  // Set when a page load during the agent's action passed through a site where the person is signed in (a sign-in redirect).
  viaAuthority: boolean;
  // Cookies when sign-in was last compared; moved on only by a comparison.
  cookieBase: Map<string, string> | null;
  // The epoch the agent last acted in; a newer one means it gets the hand-back note first.
  agentEpoch: number;
  // The person gave the browser back since the agent last acted (a pause and resume alone is not a hand-back).
  handedBack: boolean;
  cast: { follow(): Promise<void>; stop(): Promise<void> } | null;
}

// A watcher away from this computer (a paired phone) sees where a tab is, not the tokens or search words in its address.
const withoutQuery = (raw: string): string => { try { const u = new URL(raw); u.search = ''; u.hash = ''; return u.href; } catch { return ''; } };

export const BROWSER_ASK_TOOL = ERZA_BROWSER_ASK;

// One Chromium process per browser session, each with its own proxy and its own folder that is deleted on close.
export class BrowserSessions {
  private readonly live = new Map<string, LiveBrowser>();
  private readonly d: BrowserDeps;
  private launching: Promise<unknown> = Promise.resolve();
  private sweeper: NodeJS.Timeout | null = null;
  private readonly leftovers = new Set<string>();

  constructor(deps: BrowserDeps) { this.d = deps; }

  async problem(): Promise<BrowserProblem | null> { return this.d.config.browserEnabled ? browserProblem(this.d.config) : null; }

  list(projectId?: string): LiveBrowser[] { return [...this.live.values()].filter((b) => b.status !== 'closed' && (!projectId || b.projectId === projectId)); }

  get(id: string): LiveBrowser {
    const b = this.live.get(id);
    if (!b || b.status === 'closed') throw new HttpError('There is no open browser session with that id.', 404);
    return b;
  }

  ownedBy(owner: BrowserOwner): LiveBrowser | undefined { return this.list().find((b) => b.owner.kind === owner.kind && b.owner.id === owner.id); }

  async view(b: LiveBrowser, mayControl: boolean): Promise<BrowserSessionView> {
    const { width, height } = this.d.config.browserViewport;
    return {
      id: b.id, projectId: b.projectId, owner: { ...b.owner }, status: b.status, controller: b.control.controller, epoch: b.control.epoch,
      tabs: (await listTabs(b)).map((t) => (mayControl ? t : { ...t, url: withoutQuery(t.url) })), viewport: { width, height }, profile: null, authorityDomains: [...b.authority],
      pending: b.pending ? { approvalId: b.pending.approvalId, summary: b.pending.summary, host: b.pending.host } : null,
      refusals: [...b.refused].slice(-this.d.config.browserRefusalsShown).map(([host, r]) => ({ host, ...r })),
      mayControl, createdAt: b.createdAt, lastActiveAt: new Date(b.lastActive).toISOString(), expiresAt: b.expiresAt,
      ...(b.closeReason ? { closeReason: b.closeReason } : {}),
    };
  }

  touch(b: LiveBrowser): void { b.lastActive = Date.now(); }

  async start(projectId: string, owner: BrowserOwner, url?: string): Promise<LiveBrowser> {
    const c = this.d.config;
    if (!c.browserEnabled) throw new HttpError('The agent browser is switched off (ACC_BROWSER_ENABLED).', 403);
    const policy = await this.d.policy(projectId).catch((e: Error) => ({ refusal: `The project's policy could not be read (${e.message}), so no browser starts.`, refuse: () => 'no policy' }));
    if (policy.refusal) throw new HttpError(policy.refusal, 403);
    if (this.list(projectId).length >= c.browserMaxSessions) throw new HttpError(`${c.browserMaxSessions} browser sessions are open in this project already, the most at once (ACC_BROWSER_MAX_SESSIONS). Close one first.`, 409);
    if (this.list().length >= c.browserMaxTotalSessions) throw new HttpError(`${c.browserMaxTotalSessions} browser sessions are open across all projects, the most this computer runs at once (ACC_BROWSER_MAX_TOTAL_SESSIONS). Close one first.`, 409);
    const problem = await browserProblem(c);
    if (problem) throw new HttpError(`${problem.text} ${problem.detail}`, 503);
    const id = randomUUID();
    const now = Date.now();
    const b: LiveBrowser = {
      id, projectId, owner, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + c.browserMaxLifetimeMs).toISOString(), lastActive: now,
      status: 'starting', context: null, proxy: null, pid: null, dir: path.join(c.browserLiveDir, id), control: new Controller(owner.kind === 'person' ? 'person' : 'agent'),
      tabs: new Map(), active: '', nextTab: 0, notes: [], authority: new Set(c.browserSsoHosts), refused: new Map(), allowed: new Set(), viaAuthority: false, cookieBase: null, pending: null, watchers: new Set(), handoff: null, agentEpoch: 0, handedBack: false, cast: null,
    };
    this.live.set(id, b);
    await this.d.log.opened({ id, projectId, ownerKind: owner.kind, ownerId: owner.id, createdAt: b.createdAt, expiresAt: b.expiresAt });
    try {
      const run = this.launching.then(() => this.boot(b, policy.refuse));
      this.launching = run.catch(() => {});
      await run;
    } catch (e) {
      await this.close(id, 'launch-failed');
      throw new HttpError(`The browser could not start, so nothing was opened: ${(e as Error).message}`, 503);
    }
    this.d.audit({ actor: owner.kind === 'person' ? 'person' : owner.kind === 'session' ? 'agent' : 'app', area: 'browser', action: 'browser opened', projectId, ...(owner.kind === 'session' ? { sessionId: owner.id } : {}), detail: `${id} for ${owner.kind}`, outcome: 'opened' });
    this.changed(b);
    if (url) await goTo(this.tabOrThrow(b), url, c.browserNavTimeoutMs).catch(() => {});
    this.startSweeper();
    return b;
  }

  private tabOrThrow(b: LiveBrowser): Tab {
    const t = b.tabs.get(b.active);
    if (!t) throw new HttpError('The browser has no open tab.', 409);
    return t;
  }

  private async boot(b: LiveBrowser, refuse: (url: URL) => string | null): Promise<void> {
    const c = this.d.config;
    const own = Object.values(os.networkInterfaces()).flatMap((list) => (list ?? []).map((i) => i.address));
    const guard = new NetGuard({ privateHosts: [...this.d.privateHosts(b.projectId)], dnsTimeoutMs: c.egressDnsTimeoutMs, refusedPorts: [c.port, c.runnerAdminPort, c.devPort, c.codeSandboxProxyPort], ownAddresses: own, loopbackNeedsPort: true });
    const erzaHosts = new Set([...c.remoteHosts, ...c.publicHosts].map((h) => h.toLowerCase().replace(/:\d+$/, '')));
    const canary = { host: `${randomUUID()}.erza-canary.invalid`, token: randomUUID() };
    b.proxy = await startForwardProxy({
      guard, canary,
      refuse: (url) => (erzaHosts.has(url.hostname.toLowerCase()) ? `${url.hostname} is ERZA's own address, which the browser never opens.` : refuse(url)),
      onRefused: (host, why, listable) => {
        b.notes.push(`The browser was not let through to ${host}: ${why}`);
        b.refused.set(host.toLowerCase(), { why, listable });
        void this.d.log.append(b.id, { actor: 'app', kind: 'connect', class: 'refused', host, outcome: 'refused by the proxy' });
        this.d.audit({ actor: 'app', area: 'browser', action: 'browser connection refused', projectId: b.projectId, detail: `${b.id} · ${host}`, outcome: 'refused' });
      },
    });
    const known = new Set(this.list().map((x) => x.pid).filter((p): p is number => p !== null));
    const context = await launch(c, b.dir, b.proxy);
    b.context = context;
    b.pid = await newBrowserPid(known, c.browserLaunchTimeoutMs).catch(() => null);
    const bypass = await overridden(context, canary, c.browserNavTimeoutMs);
    if (bypass) throw new Error(bypass);
    const on = { changed: () => this.changed(b), maxTabs: c.browserMaxTabs, navTimeoutMs: c.browserNavTimeoutMs };
    // Every hop of a redirect is its own request here, so a sign-in round trip through a signed-in site is seen.
    context.on('request', (req) => { if (req.isNavigationRequest() && [...b.authority].some((d) => under(hostOf(req.url()), d))) b.viaAuthority = true; });
    // An extension that shows up later (a policy can force one in) would see every page outside ERZA's checks: the session ends.
    const extensionSeen = (url: string) => {
      if (!isExtension(url) || b.status === 'closed') return;
      this.d.audit({ actor: 'app', area: 'browser', action: 'browser closed', projectId: b.projectId, detail: `${b.id}: an extension started in the browser`, outcome: 'closed' });
      void this.close(b.id, 'crashed');
    };
    context.on('serviceworker', (w) => extensionSeen(w.url()));
    context.on('backgroundpage', (p) => extensionSeen(p.url()));
    const watchPage = (p: Page) => { extensionSeen(p.url()); p.on('framenavigated', (f) => extensionSeen(f.url())); };
    context.on('page', (p) => { watchPage(p); adopt(b, p, on); });
    for (const p of context.pages()) { watchPage(p); adopt(b, p, on); }
    if (!b.tabs.size) adopt(b, await context.newPage(), on);
    context.on('close', () => { if (b.status !== 'closed') void this.close(b.id, 'crashed'); });
    await context.route('**/*', (route) => this.screenNavigation(b, route));
    b.status = 'open';
    await this.d.log.update(b.id, { status: 'open', pid: b.pid });
  }

  // N1: while the agent drives, a page that sends a form by itself (no act it made, no approval) is held and asked about.
  // M3: a write (any method but GET) into a signed-in site from a frame of another site is held too, page load or fetch, armed or not.
  private async screenNavigation(b: LiveBrowser, route: Route): Promise<void> {
    const req = route.request();
    const frame = (() => { try { return req.frame(); } catch { return null; } })();
    const page = frame?.page() ?? null;
    const tab = [...b.tabs.values()].find((t) => t.page === page);
    const host = hostOf(req.url());
    const write = req.method() !== 'GET';
    const formSend = write && req.isNavigationRequest() && !!page && frame === page.mainFrame() && b.control.controller === 'agent' && (!tab || tab.armedUntil < Date.now());
    const into = write && b.control.controller !== 'person' ? crossSiteWrite(host, frame ? hostOf(frame.url()) : '', [...b.authority], [...b.allowed]) : null;
    if (!formSend && !into) { await route.continue().catch(() => {}); return; }
    const summary = into
      ? `A page of ${hostOf(frame?.url() ?? '') || 'another site'} in the ERZA browser is sending data to ${host}, where you are signed in.`
      : `A page in the ERZA browser is sending a form to ${host} by itself, without an action the agent took.`;
    const allowed = await this.askPerson(b, summary, host, into ? 'cross-site-send' : 'navigation').catch(() => false);
    void this.d.log.append(b.id, { actor: 'app', kind: into ? 'cross-site-send' : 'form-send', class: 'sensitive', host, outcome: allowed ? 'allowed by the person' : 'held and refused' });
    if (allowed) await route.continue().catch(() => {}); else await route.abort('blockedbyclient').catch(() => {});
  }

  // One question at a time; the pending question shows in the panel and is answered in the conversation.
  async askPerson(b: LiveBrowser, summary: string, host: string, kind: string, grant?: { covers: string; keys: string[] }, preview?: string): Promise<boolean> {
    if (b.pending) throw new HttpError(b.pending.approvalId === null ? 'The person was asked to take over the browser; wait until they hand it back.' : 'ERZA is waiting for the person to answer another question about this browser; wait for that answer first.', 409);
    const abort = new AbortController();
    const asked = this.d.ask(b.owner, summary, abort.signal, grant, preview);
    if (asked.approvalId !== null) b.pending = { approvalId: asked.approvalId, summary, host, abort };
    this.changed(b);
    try {
      const d = await asked.decision;
      if (d.allow && d.scope === 'session' && grant) for (const k of grant.keys) if (k.startsWith('domain:')) b.allowed.add(k.slice('domain:'.length));
      this.d.audit({ actor: 'app', area: 'browser', action: 'browser sensitive action', projectId: b.projectId, ...(b.owner.kind === 'session' ? { sessionId: b.owner.id } : {}), detail: `${b.id} · ${kind} on ${host}`, outcome: d.allow ? (d.scope === 'session' ? 'allowed for the session on this site' : 'allowed') : 'denied' });
      return d.allow;
    } finally {
      if (b.pending?.abort === abort) b.pending = null;
      this.changed(b);
    }
  }

  changed(b: LiveBrowser): void {
    if (b.status === 'closed') return;
    this.d.changed(b.projectId, b.id);
    void b.cast?.follow();
    if (!b.watchers.size) return;
    void this.view(b, true).then((session) => { for (const w of b.watchers) w({ type: 'state', session }); }).catch(() => {});
  }

  async close(id: string, reason: BrowserCloseReason): Promise<void> {
    const b = this.live.get(id);
    if (!b || b.status === 'closed') return;
    b.status = 'closed';
    b.closeReason = reason;
    b.pending?.abort.abort();
    for (const w of b.watchers) w({ type: 'closed', reason });
    b.watchers.clear();
    await b.cast?.stop().catch(() => {});
    const ended = await Promise.race([(b.context?.close() ?? Promise.resolve()).then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), this.d.config.browserLaunchTimeoutMs).unref())]);
    if (!ended && b.pid !== null) killTree(b.pid);
    await b.proxy?.close().catch(() => {});
    const cleaned = this.removeFolder(b.dir);
    this.live.delete(id);
    if (!cleaned) await this.d.log.append(id, { actor: 'app', kind: 'cleanup', class: 'read', host: null, outcome: 'cleanup pending: the folder was busy and is deleted on the next sweep' }).catch(() => {});
    await this.d.log.closed(id, reason).catch(() => {});
    this.d.audit({ actor: reason === 'person' ? 'person' : reason === 'agent' ? 'agent' : 'app', area: 'browser', action: 'browser closed', projectId: b.projectId, detail: `${id}: ${reason}${cleaned ? '' : ' · cleanup pending'}`, outcome: 'closed' });
    this.d.changed(b.projectId, id);
  }

  // A folder still held open (EBUSY on Windows) is kept for the next sweep; it never stops a close.
  private removeFolder(dir: string): boolean {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      this.leftovers.delete(dir);
      return true;
    } catch {
      this.leftovers.add(dir);
      return false;
    }
  }

  async ownerEnded(owner: BrowserOwner): Promise<void> {
    const b = this.ownedBy(owner);
    if (b) await this.close(b.id, 'owner-ended');
  }

  async sweep(now = Date.now()): Promise<void> {
    const c = this.d.config;
    for (const dir of [...this.leftovers]) this.removeFolder(dir);
    for (const b of this.list()) {
      if (now >= Date.parse(b.expiresAt)) await this.close(b.id, 'lifetime');
      else if (!b.watchers.size && now - b.lastActive >= c.browserIdleMs) await this.close(b.id, 'idle');
    }
    await this.d.log.sweep(c.browserLogRetentionDays).catch(() => {});
  }

  private startSweeper(): void {
    this.sweeper ??= setInterval(() => { void this.sweep(); }, this.d.config.browserSweepMs);
    this.sweeper.unref();
  }

  // At boot: nothing from before a restart is resumed; leftovers are killed, folders deleted, rows marked recovered.
  async recover(): Promise<number> {
    const c = this.d.config;
    const rows = await this.d.log.unclosed();
    for (const r of rows) {
      if (r.pid !== null && await leftoverBrowser(r.pid, r.createdAt, c.browserLaunchTimeoutMs, c.browserLaunchTimeoutMs)) killTree(r.pid);
      await this.d.log.closed(r.id, 'recovered');
      this.d.audit({ actor: 'app', area: 'browser', action: 'browser closed', detail: `${r.id}: recovered after a restart`, outcome: 'closed' });
    }
    // One folder at a time: a folder a scanner holds (EPERM) is retried by the sweep, and the rest still go.
    const dirs = fs.existsSync(c.browserLiveDir) ? fs.readdirSync(c.browserLiveDir).map((n) => path.join(c.browserLiveDir, n)) : [];
    for (const dir of dirs) this.removeFolder(dir);
    if (this.leftovers.size) this.startSweeper();
    return rows.length;
  }

  async stopAll(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
    await Promise.all(this.list().map((b) => this.close(b.id, 'shutdown')));
  }
}
