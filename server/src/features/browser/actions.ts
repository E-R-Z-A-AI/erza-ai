import type { Locator } from 'playwright-core';
import type { BrowserActionClass } from '../../../../contracts/browser.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { textLabels } from '../../shared/personal-labels.ts';
import { fenceUntrusted } from '../../shared/untrusted.ts';
import type { BrowserLog } from './action-log.ts';
import { classify, under, type BrowserVerb, type ElementFacts, type Verdict } from './classify.ts';
import { authCookies, handbackNote, signedInSince } from './handoff.ts';
import { elementFacts, extract, fullPageClip, hostOf, labelText, maskSecrets, NO_ELEMENT, snapshot } from './inspect.ts';
import { allowedNow, type BrowserSessions, type LiveBrowser } from './sessions.ts';
import { checkedUrl, goTo, listTabs, tabOf, type Tab } from './tabs.ts';
import { holdsSecret, secretsOf, type VaultActions } from './vault-actions.ts';

export interface ActionDeps { config: Config; sessions: BrowserSessions; log: BrowserLog; audit: Audit; vault?: VaultActions }
// text: what goes back to the agent, page text already fenced; image: a JPEG screenshot in base64.
export interface ToolAnswer { text: string; image?: string }

type Body = Record<string, unknown>;
const REF = /^[a-z0-9]{1,16}$/i;

// The only way an agent or a workflow step reaches a page: control, then facts, then class, then the gate, then Playwright, then the log.
export class BrowserActions {
  private readonly d: ActionDeps;
  private readonly queues = new WeakMap<LiveBrowser, Promise<unknown>>();

  constructor(deps: ActionDeps) { this.d = deps; }

  private pageText(text: string): string { return labelText(text, this.d.config.untrustedLabelChars); }

  private str(v: unknown, name: string, max = this.d.config.browserTextMaxChars): string {
    if (typeof v !== 'string' || !v) throw new HttpError(`${name} must be text.`);
    if (v.length > max) throw new HttpError(`${name} is longer than ${max} characters.`);
    return v;
  }

  private optStr(v: unknown, name: string): string | undefined { return v === undefined ? undefined : this.str(v, name); }

  private urlText(b: LiveBrowser, url: string): string {
    const secrets = secretsOf(b);
    return maskSecrets(url, [...secrets, ...secrets.map(encodeURIComponent)]);
  }

  private fence(text: string, source: string): string { return fenceUntrusted(text, source, this.d.config.untrustedLabelChars); }

  // One call at a time per browser: parallel tool calls would race the tab's fills and the pending question.
  run(b: LiveBrowser, verb: BrowserVerb, body: Body): Promise<ToolAnswer> {
    const next = (this.queues.get(b) ?? Promise.resolve()).then(() => this.runNow(b, verb, body));
    this.queues.set(b, next.catch(() => {}));
    return next;
  }

  private async runNow(b: LiveBrowser, verb: BrowserVerb, body: Body): Promise<ToolAnswer> {
    if (b.status === 'closed') throw new HttpError('The browser was closed.', 409);
    const busy = b.control.agentMayAct();
    if (busy) throw new HttpError(busy, 409);
    const epoch = b.control.epoch;
    const told = b.handedBack ? await handbackNote(b) : b.agentEpoch !== epoch ? 'The person paused the browser and resumed it. Take a new snapshot before acting.' : null;
    b.handedBack = false;
    b.agentEpoch = epoch;
    this.d.sessions.touch(b);
    for (const t of b.tabs.values()) t.armedUntil = 0;
    await this.signedInByRedirect(b);
    if (!b.cookieBase && b.authority.size) b.cookieBase = await authCookies(b, this.d.config.browserTrackerCookies);
    const answer = await this.verb(b, verb, body, epoch);
    await this.signedInByRedirect(b);
    const notes = b.notes.splice(0);
    const extra = [told, ...notes].filter(Boolean).join('\n');
    return extra ? { ...answer, text: `${extra}\n\n${answer.text}` } : answer;
  }

  private async verb(b: LiveBrowser, verb: BrowserVerb, body: Body, epoch: number): Promise<ToolAnswer> {
    const { config: c } = this.d;
    switch (verb) {
      case 'navigate': case 'open': {
        const raw = verb === 'open' && body.url === undefined ? null : body.url;
        const tab = tabOf(b, this.optStr(body.tabId, 'tabId'));
        if (raw === null) return this.where(b, tab);
        const url = String(raw);
        const v = classify(this.input(b, tab, verb, { url }));
        if (v.class === 'refused') return this.refuse(b, tab, verb, v, null);
        const note = v.class === 'sensitive' ? await this.confirm(b, tab, verb, v, `Open ${hostOf(url)} — ${v.reason}.`, null) : '';
        const target = checkedUrl(url);
        this.stillAgent(b, epoch);
        const status = await goTo(tab, target, c.browserNavTimeoutMs);
        await this.record(b, tab, verb, v, `${status === null ? 'opened' : `opened, status ${status}`}${note}`);
        return this.where(b, tab, status);
      }
      case 'snapshot': {
        const tab = tabOf(b, this.optStr(body.tabId, 'tabId'));
        const s = await snapshot(tab.page, c.browserSnapshotChars, secretsOf(b));
        await this.record(b, tab, verb, classify(this.input(b, tab, verb)), 'read');
        return { text: `${(await this.where(b, tab)).text}\n\n${this.fence(s.text, `snapshot of ${hostOf(tab.page.url())}`)}${s.truncated ? '\n[Cut at ERZA\'s snapshot limit.]' : ''}` };
      }
      case 'extract': {
        const what = body.what;
        if (what !== 'text' && what !== 'links' && what !== 'tables') throw new HttpError('what must be text, links or tables.');
        const tab = tabOf(b);
        const target = body.ref === undefined ? null : await this.element(tab, body.ref);
        const s = await extract(tab.page, what, target, c.browserSnapshotChars, secretsOf(b));
        await this.record(b, tab, verb, classify(this.input(b, tab, verb)), 'read');
        return { text: `${this.fence(s.text, `${what} of ${hostOf(tab.page.url())}`)}${s.truncated ? '\n[Cut at ERZA\'s snapshot limit.]' : ''}` };
      }
      case 'screenshot': {
        const tab = tabOf(b);
        const target = body.ref === undefined ? null : await this.element(tab, body.ref);
        if (await holdsSecret(tab, secretsOf(b))) throw new HttpError('A saved sign-in ERZA typed is still in a field of this page, so no screenshot is taken. Go on once the page has moved past the sign-in.', 409);
        const shot = target ? await target.screenshot({ type: 'jpeg', quality: c.browserStreamQuality }) : await tab.page.screenshot({ type: 'jpeg', quality: c.browserStreamQuality, ...(body.fullPage === true ? { fullPage: true, clip: await fullPageClip(tab.page, c.browserScreenshotMaxHeight, c.browserViewport.width) } : {}) });
        this.stillAgent(b, epoch);
        await this.record(b, tab, verb, classify(this.input(b, tab, verb)), 'read');
        return { text: `Screenshot of ${hostOf(tab.page.url())}.`, image: shot.toString('base64') };
      }
      case 'scroll': {
        const tab = tabOf(b);
        const dx = Number(body.dx ?? 0);
        const dy = Number(body.dy ?? 0);
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new HttpError('dx and dy must be numbers.');
        const target = body.ref === undefined ? null : await this.element(tab, body.ref);
        this.stillAgent(b, epoch);
        if (target) await target.scrollIntoViewIfNeeded();
        else await tab.page.mouse.wheel(dx, dy);
        await this.record(b, tab, verb, classify(this.input(b, tab, verb)), 'scrolled');
        return { text: 'Scrolled.' };
      }
      case 'wait': {
        const tab = tabOf(b);
        const ms = Math.min(Number(body.ms ?? 0) || 0, c.browserActionTimeoutMs);
        const text = this.optStr(body.forText, 'forText');
        if (text) await tab.page.getByText(text).first().waitFor({ timeout: c.browserActionTimeoutMs }).catch(() => { throw new HttpError(`The text did not appear within ${c.browserActionTimeoutMs} ms.`, 408); });
        else if (ms > 0) await tab.page.waitForTimeout(ms);
        return this.where(b, tab);
      }
      case 'tabs': return this.tabs(b, body, epoch);
      case 'sign-in': case 'upload': {
        if (!this.d.vault) throw new HttpError('This is not available in the ERZA browser here.', 409);
        const text = await this.d.vault[verb === 'sign-in' ? 'signIn' : 'upload'](b, tabOf(b), body, () => this.stillAgent(b, epoch));
        return { text: `${text}\n${(await this.where(b, tabOf(b))).text}` };
      }
      case 'click': case 'type': case 'press': case 'select': return this.act(b, verb, body, epoch);
      case 'ask-person': {
        const reason = this.str(body.reason, 'reason', c.browserReasonMaxChars);
        const tab = b.tabs.get(b.active);
        const host = tab ? hostOf(tab.page.url()) : '';
        if (b.pending?.approvalId) throw new HttpError('ERZA is waiting for the person to answer a question about this browser; wait for that answer first.', 409);
        b.pending = { approvalId: null, summary: `The agent asks you to take over the browser: ${reason}`, host, abort: new AbortController() };
        this.d.sessions.changed(b);
        await this.d.log.append(b.id, { actor: 'agent', kind: 'ask-person', class: 'read', host, outcome: 'asked the person to take over' });
        return { text: 'The person was asked to take over the browser. While they use it, browser tools are refused; when they hand it back you get a note. Wait, then take a new snapshot.' };
      }
      case 'close': {
        await this.d.sessions.close(b.id, 'agent');
        return { text: 'The browser is closed.' };
      }
    }
  }

  // A sign-in redirect through a site where the person is signed in can sign the agent in elsewhere: that site asks from now on too.
  // The flag stays while a tab still shows a signed-in site: a sign-in page may post back to another site after the action ended.
  private async signedInByRedirect(b: LiveBrowser): Promise<void> {
    if (!b.viaAuthority || !b.cookieBase || b.status === 'closed') return;
    const now = await authCookies(b, this.d.config.browserTrackerCookies);
    const gained = signedInSince(b.cookieBase, now).filter((d) => !b.authority.has(d));
    b.cookieBase = now;
    b.viaAuthority = [...b.tabs.values()].some((t) => [...b.authority].some((d) => under(hostOf(t.page.url()), d)));
    if (!gained.length) return;
    for (const d of gained) b.authority.add(d);
    b.notes.push(`Signed in through the person's account on: ${gained.join(', ')}. Acting there now asks the person.`);
    await this.d.log.update(b.id, { authority: [...b.authority] }).catch(() => {});
    this.d.audit({ actor: 'app', area: 'browser', action: 'browser signed in by redirect', projectId: b.projectId, detail: `${b.id} · ${gained.join(', ')}`, outcome: 'marked signed in' });
    this.d.sessions.changed(b);
  }

  private async tabs(b: LiveBrowser, body: Body, epoch: number): Promise<ToolAnswer> {
    const action = body.action ?? 'list';
    if (action === 'open') {
      if (b.tabs.size >= this.d.config.browserMaxTabs) throw new HttpError(`The browser has ${this.d.config.browserMaxTabs} tabs open, the most it may (ACC_BROWSER_MAX_TABS). Close one first.`, 409);
      const url = body.url === undefined ? null : String(body.url);
      if (url !== null) {
        const v = classify(this.input(b, tabOf(b), 'navigate', { url }));
        if (v.class === 'refused') return this.refuse(b, tabOf(b), 'tabs', v, null);
        if (v.class === 'sensitive') await this.confirm(b, tabOf(b), 'tabs', v, `Open ${hostOf(url)} in a new tab — ${v.reason}.`, null);
      }
      this.stillAgent(b, epoch);
      const page = await b.context!.newPage();
      const tab = [...b.tabs.values()].find((t) => t.page === page);
      if (!tab) throw new HttpError('The new tab could not be opened.', 409);
      b.active = tab.id;
      if (url) { this.stillAgent(b, epoch); await goTo(tab, checkedUrl(url), this.d.config.browserNavTimeoutMs); }
      this.d.sessions.changed(b);
    } else if (action === 'activate') {
      b.active = tabOf(b, this.str(body.tabId, 'tabId')).id;
      await b.tabs.get(b.active)!.page.bringToFront().catch(() => {});
      this.d.sessions.changed(b);
    } else if (action === 'close') {
      this.stillAgent(b, epoch);
      await tabOf(b, this.str(body.tabId, 'tabId')).page.close();
    } else if (action !== 'list') throw new HttpError('action must be list, open, activate or close.');
    const tabs = await listTabs(b);
    return { text: this.fence(tabs.map((t) => `${t.active ? '* ' : '  '}${t.tabId}: ${t.title} (${this.urlText(b, t.url)})`).join('\n') || 'No tabs.', 'tabs of the ERZA browser') };
  }

  private async element(tab: Tab, ref: unknown): Promise<Locator> {
    if (typeof ref !== 'string' || !REF.test(ref)) throw new HttpError('ref must be an element reference from browser_snapshot, such as e12.');
    const target = tab.page.getByRef(ref);
    if (await target.count().catch(() => 0) === 0) throw new HttpError(`There is no element ${ref} on the page now; take a new snapshot.`, 409);
    return target;
  }

  private input(b: LiveBrowser, tab: Tab, verb: BrowserVerb, more: { url?: string; element?: ElementFacts | null; typing?: { personal: boolean; submit: boolean } } = {}) {
    const c = this.d.config;
    return { verb, pageHost: hostOf(tab.page.url()), authority: [...b.authority], allowed: allowedNow(b), guardOffSite: [...b.authority].some((d) => !c.browserSsoHosts.includes(d)), payHosts: c.browserPayHosts, payWords: c.browserPayWords, ...more };
  }

  private async act(b: LiveBrowser, verb: 'click' | 'type' | 'press' | 'select', body: Body, epoch: number): Promise<ToolAnswer> {
    const c = this.d.config;
    const tab = tabOf(b);
    const page = tab.page;
    let target: Locator;
    let key = '';
    if (verb === 'press') {
      key = this.str(body.key, 'key', c.browserKeyMaxChars);
      target = page.locator(':focus');
    } else target = await this.element(tab, body.ref);
    const text = verb === 'type' ? this.str(body.text, 'text') : '';
    const submit = verb === 'type' ? body.submit === true : verb === 'press' && key === 'Enter';
    const values = verb === 'select' ? body.values : undefined;
    if (verb === 'select' && (!Array.isArray(values) || values.some((v) => typeof v !== 'string'))) throw new HttpError('values must be a list of option values or labels.');
    const labels = text ? textLabels(text) : [];
    const typing = verb === 'type' || verb === 'press' ? { personal: labels.includes('personal') || labels.includes('secret'), submit } : undefined;
    const facts = verb === 'press' && await target.count().catch(() => 0) === 0 ? NO_ELEMENT : await elementFacts(target, tab.fills);
    let v: Verdict;
    try { v = classify(this.input(b, tab, verb, { element: facts, ...(typing ? { typing } : {}) })); } catch { v = { class: 'sensitive', rule: 'R7', reason: 'ERZA could not classify this action, so it asks' }; }
    if (v.class === 'refused') return this.refuse(b, tab, verb, v, facts);
    let approvalNote = '';
    if (v.class === 'sensitive') {
      const host = facts?.frameHost || hostOf(page.url());
      const what = `${verb === 'click' ? 'Click' : verb === 'type' ? `Type into${submit ? ' and send' : ''}` : verb === 'press' ? `Press ${key} in` : 'Choose in'} ${facts ? `the ${facts.role || facts.tag}${facts.label ? ` the page labels [${this.pageText(facts.label)}]` : ''}` : 'an element ERZA could not read'} on ${host} — ${v.reason}.`;
      approvalNote = await this.confirm(b, tab, verb, v, what, facts, verb === 'type' ? text : verb === 'select' ? (values as string[]).join(', ') : undefined, host);
    }
    if (verb === 'click') await target.click({ trial: true, timeout: c.browserActionTimeoutMs });
    this.stillAgent(b, epoch);
    tab.armedUntil = Date.now() + c.browserActionTimeoutMs;
    if (verb === 'click' && v.follow) await goTo(tab, v.follow, c.browserNavTimeoutMs);
    else if (verb === 'click') await target.click({ force: true, button: body.button === 'right' || body.button === 'middle' ? body.button : 'left', clickCount: body.double === true ? 2 : 1, timeout: c.browserActionTimeoutMs });
    else if (verb === 'type') {
      await target.fill(text, { timeout: c.browserActionTimeoutMs });
      if (facts?.fillKey) { const was = tab.fills.get(facts.fillKey) ?? { personal: false, text: false }; tab.fills.set(facts.fillKey, { personal: was.personal || typing!.personal, text: was.text || (facts.editable && !facts.search) }); }
      if (submit) { this.stillAgent(b, epoch); await target.press('Enter', { timeout: c.browserActionTimeoutMs }); }
    } else if (verb === 'press') await page.keyboard.press(key);
    else await target.selectOption(values as string[], { timeout: c.browserActionTimeoutMs });
    await this.record(b, tab, verb, v, `done${approvalNote}`, facts);
    await page.waitForLoadState('domcontentloaded', { timeout: c.browserNavTimeoutMs }).catch(() => {});
    return this.where(b, tab);
  }

  // A sensitive action goes to the person; a browser with nobody to ask (a workflow step) refuses it.
  private async confirm(b: LiveBrowser, tab: Tab, verb: string, v: Verdict, what: string, facts: ElementFacts | null, preview?: string, host = hostOf(tab.page.url())): Promise<string> {
    const grant = v.rule === 'R3' && v.domain ? { covers: `acting on ${v.domain} in the ERZA browser for the rest of this session`, keys: [`domain:${v.domain}`] } : undefined;
    const allowed = b.owner.kind === 'session' ? await this.d.sessions.askPerson(b, what, host, verb, grant, preview).catch((e) => { if (e instanceof HttpError && e.status === 409) throw e; return false; }) : false;
    if (allowed) return ' (allowed by the person)';
    await this.record(b, tab, verb, v, b.owner.kind === 'session' ? 'denied by the person' : 'refused: nobody to ask', facts);
    throw new HttpError(b.owner.kind === 'session' ? `The person did not allow this: ${what}` : `Refused: ${v.reason}, and a workflow step has nobody to ask.`, 403);
  }

  // A take-over between the check and the dispatch wins: the input is not sent.
  private stillAgent(b: LiveBrowser, epoch: number): void {
    if (b.control.epoch !== epoch || b.control.agentMayAct()) throw new HttpError('The person took over the browser before this was done, so it was not done.', 409);
  }

  private async where(b: LiveBrowser, tab: Tab, status?: number | null): Promise<ToolAnswer> {
    const title = await tab.page.title().catch(() => '');
    return { text: `Tab ${tab.id}${status ? `, status ${status}` : ''}:\n${this.fence(`${title}\n${this.urlText(b, tab.page.url())}`, 'page title and address')}` };
  }

  private async refuse(b: LiveBrowser, tab: Tab, verb: string, v: Verdict, facts: ElementFacts | null): Promise<never> {
    await this.record(b, tab, verb, v, `refused: ${v.rule}`, facts);
    this.d.audit({ actor: 'agent', area: 'browser', action: 'browser action refused', projectId: b.projectId, ...(b.owner.kind === 'session' ? { sessionId: b.owner.id } : {}), detail: `${b.id} · ${verb} · ${v.rule}`, outcome: 'refused' });
    throw new HttpError(`Refused: ${v.reason}.`, 422);
  }

  async record(b: LiveBrowser, tab: Tab, kind: string, v: Verdict | { class: BrowserActionClass; rule: string }, outcome: string, facts?: ElementFacts | null, actor: 'agent' | 'app' = 'agent'): Promise<void> {
    await this.d.log.append(b.id, { actor, kind, class: v.class, host: hostOf(tab.page.url()) || null, outcome, detail: facts ? `${facts.tag}${facts.type ? `[${facts.type}]` : ''}${facts.role ? ` ${facts.role}` : ''} · ${v.rule}` : v.rule }).catch(() => {});
  }
}
