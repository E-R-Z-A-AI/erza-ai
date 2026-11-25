import type { Locator, Page } from 'playwright-core';
import type { BrowserActStep, BrowserActTarget } from '../../../../contracts/browser.ts';
import type { Config } from '../../shared/config.ts';
import { textLabels } from '../../shared/personal-labels.ts';
import type { BrowserActions } from './actions.ts';
import { addressRefusal, classify, type Verdict } from './classify.ts';
import { elementFacts, extract, hostOf, labelText, NO_ELEMENT, snapshot } from './inspect.ts';
import type { BrowserProfiles } from './profiles.ts';
import { allowedNow, type BrowserSessions, type LiveBrowser } from './sessions.ts';
import { checkedUrl, goTo, tabOf, type Tab } from './tabs.ts';

export interface StepRunDeps { config: Config; sessions: BrowserSessions; actions: BrowserActions; profiles: BrowserProfiles | null }
// approved: the one action the person allowed when the step waited for them, named by its place and by what was asked.
export interface PageRequest { projectId: string | null; runId: string; url: string; waitFor?: string; extract: 'text' | 'links' | 'snapshot'; screenshot: boolean; timeoutMs?: number; profile?: string; actions?: BrowserActStep[]; approved?: { index: number; summary: string; profile?: boolean } }
// needs: an action that waits for the person; the step parks with it and runs again once they answer.
export interface PageResult { url: string; title: string; status: number | null; content: string; screenshot?: Buffer; needs?: { index: number; summary: string; profile?: boolean } }

const PROFILE_INDEX = -1;
const fail = (text: string): never => { throw new Error(text); };

async function one(page: Page, t: BrowserActTarget, place: number): Promise<Locator> {
  const target = t.role ? page.getByRole(t.role as Parameters<Page['getByRole']>[0], t.name ? { name: t.name, exact: true } : {})
    : t.label ? page.getByLabel(t.label, { exact: true })
    : t.text ? page.getByText(t.text, { exact: true }) : fail(`Action ${place + 1} names no element.`);
  const n = await target.count();
  if (n !== 1) fail(`Action ${place + 1}: ${n === 0 ? 'no element' : `${n} elements`} on the page match ${JSON.stringify(t)}; it must match exactly one.`);
  return target;
}

// The workflow steps: open one page, optionally act on it, read it, close. Nothing here has a person to ask on the spot,
// so an action that needs one comes back as needs and the step waits in the Inbox.
export class BrowserStepRuns {
  private readonly d: StepRunDeps;

  constructor(deps: StepRunDeps) { this.d = deps; }

  async run(req: PageRequest, signal: AbortSignal): Promise<PageResult> {
    const c = this.d.config;
    if (!req.projectId) throw new Error('A browser step needs a project: set "Runs in project" in the workflow settings.');
    if (classify({ verb: 'navigate', url: req.url, pageHost: '', authority: [], allowed: [], payHosts: [], payWords: [] }).class === 'refused') throw new Error(`Refused: ${addressRefusal(req.url)}.`);
    const row = req.profile ? (await this.d.profiles?.byName(req.projectId, req.profile)) ?? fail(`There is no browser profile named ${JSON.stringify(req.profile)} in this project.`) : null;
    const profileId = row?.id;
    const ask = `open the ERZA browser with your saved profile ${JSON.stringify(row?.name)}${row?.authority.length ? `, signed in on ${row.authority.slice(0, c.browserRefusalsShown).join(', ')}` : ''}`;
    const profileOk = !row || req.approved?.profile === true || (req.approved?.index === PROFILE_INDEX && req.approved.summary === ask);
    if (!profileOk) return { url: req.url, title: '', status: null, content: '', needs: { index: PROFILE_INDEX, summary: ask } };
    const b = await this.d.sessions.start(req.projectId, { kind: 'run', id: req.runId }, undefined, profileId);
    const stop = () => { void this.d.sessions.close(b.id, 'owner-ended'); };
    signal.addEventListener('abort', stop, { once: true });
    try {
      const nav = classify({ verb: 'navigate', url: req.url, pageHost: '', authority: [...b.authority], allowed: allowedNow(b), payHosts: [], payWords: [] });
      if (nav.class !== 'read') throw new Error(`Refused: ${nav.reason}, and a workflow step has nobody to ask.`);
      const tab = tabOf(b);
      const timeout = Math.min(req.timeoutMs ?? c.browserNavTimeoutMs, c.browserNavTimeoutMs);
      const status = await goTo(tab, checkedUrl(req.url), timeout);
      const refused = b.refused.get(hostOf(tab.page.url())) ?? b.refused.get(hostOf(req.url));
      if (refused) throw new Error(`Refused: ${refused.why}`);
      await this.d.actions.record(b, tab, 'navigate', nav, status === null ? 'opened' : `opened, status ${status}`, null, 'app');
      const needs = req.actions?.length ? await this.act(b, tab, req.actions, req.approved?.index === PROFILE_INDEX ? undefined : req.approved, !!row) : null;
      const seen = { url: tab.page.url(), title: await tab.page.title().catch(() => ''), status };
      if (needs) return { ...seen, content: '', needs };
      if (req.waitFor) await tab.page.getByText(req.waitFor).first().waitFor({ timeout });
      const read = req.extract === 'snapshot' ? await snapshot(tab.page, c.browserSnapshotChars) : await extract(tab.page, req.extract, null, c.browserSnapshotChars);
      const shot = req.screenshot ? await tab.page.screenshot({ type: 'jpeg', quality: c.browserStreamQuality }) : undefined;
      await this.d.actions.record(b, tab, req.extract === 'snapshot' ? 'snapshot' : 'extract', nav, 'read', null, 'app');
      return { ...seen, url: tab.page.url(), content: read.text, ...(shot ? { screenshot: shot } : {}) };
    } finally {
      signal.removeEventListener('abort', stop);
      await this.d.sessions.close(b.id, 'owner-ended');
    }
  }

  // Each action is classed from the page, as the agent's are. Refused stops the step; sensitive waits for the person,
  // and only the one action they allowed, asked the same way, goes on when the step runs again.
  private async act(b: LiveBrowser, tab: Tab, actions: BrowserActStep[], approved: PageRequest['approved'], withProfile: boolean): Promise<PageResult['needs'] | null> {
    const c = this.d.config;
    if (actions.length > c.browserActMaxActions) fail(`A browser step holds at most ${c.browserActMaxActions} actions (ACC_BROWSER_ACT_MAX_ACTIONS).`);
    let used = false;
    for (const [i, a] of actions.entries()) {
      const page = tab.page;
      const target = a.do === 'press' ? page.locator(':focus') : await one(page, a.target, i);
      const facts = a.do === 'press' && await target.count().catch(() => 0) === 0 ? NO_ELEMENT : await elementFacts(target, tab.fills);
      const typing = a.do === 'type' || a.do === 'press' ? { personal: a.do === 'type' && textLabels(a.text).some((l) => l === 'personal' || l === 'secret'), submit: a.do === 'type' ? a.submit === true : a.key === 'Enter' } : undefined;
      let v: Verdict;
      try { v = classify({ verb: a.do, pageHost: hostOf(page.url()), element: facts, ...(typing ? { typing } : {}), authority: [...b.authority], allowed: allowedNow(b), payHosts: c.browserPayHosts, payWords: c.browserPayWords }); } catch { v = { class: 'sensitive', rule: 'R7', reason: 'ERZA could not classify this action, so it asks' }; }
      if (v.class === 'refused') {
        await this.d.actions.record(b, tab, a.do, v, `refused: ${v.rule}`, facts, 'app');
        fail(`Action ${i + 1} refused: ${v.reason}.`);
      }
      if (v.class === 'sensitive') {
        const host = facts?.frameHost || hostOf(page.url());
        const summary = `${a.do === 'press' ? `press ${a.key} in` : a.do} ${facts ? `the ${facts.role || facts.tag}${facts.label ? ` the page labels [${labelText(facts.label, c.untrustedLabelChars)}]` : ''}` : 'an element ERZA could not read'} on ${host} (action ${i + 1}) — ${v.reason}`;
        if (used) fail(`Action ${i + 1} needs your approval too (${v.reason}); a browser step carries out one approved action, so put it in a step of its own.`);
        if (approved?.index !== i || approved.summary !== summary) {
          await this.d.actions.record(b, tab, a.do, v, 'waiting for the person', facts, 'app');
          return { index: i, summary, ...(withProfile ? { profile: true } : {}) };
        }
        used = true;
      }
      tab.armedUntil = Date.now() + c.browserActionTimeoutMs;
      if (a.do === 'click') await (v.follow ? goTo(tab, v.follow, c.browserNavTimeoutMs) : target.click({ timeout: c.browserActionTimeoutMs }));
      else if (a.do === 'type') {
        await target.fill(a.text, { timeout: c.browserActionTimeoutMs });
        if (facts && 'fillKey' in facts && facts.fillKey) { const was = tab.fills.get(facts.fillKey) ?? { personal: false, text: false }; tab.fills.set(facts.fillKey, { personal: was.personal || typing!.personal, text: was.text || (facts.editable && !facts.search) }); }
        if (a.submit) await target.press('Enter', { timeout: c.browserActionTimeoutMs });
      } else if (a.do === 'press') await page.keyboard.press(a.key);
      else await target.selectOption(a.values, { timeout: c.browserActionTimeoutMs });
      await this.d.actions.record(b, tab, a.do, v, used && v.class === 'sensitive' ? 'done (allowed by the person)' : 'done', facts, 'app');
      await page.waitForLoadState('domcontentloaded', { timeout: c.browserNavTimeoutMs }).catch(() => {});
    }
    return null;
  }
}
