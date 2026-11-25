import type { Download, Page } from 'playwright-core';
import type { BrowserTab } from '../../../../contracts/browser.ts';
import { HttpError } from '../../shared/http.ts';
import { addressRefusal } from './classify.ts';
import type { Fills } from './inspect.ts';

// secrets: a saved sign-in ERZA typed here, masked in everything read back to the agent from any tab of the session.
export interface Tab { id: string; page: Page; fills: Fills; armedUntil: number; secrets: string[] }

export interface TabHost {
  tabs: Map<string, Tab>;
  active: string;
  nextTab: number;
  notes: string[];
}

export interface TabEvents { changed: () => void; maxTabs: number; navTimeoutMs: number; download?: (d: Download) => void }

// Every page of the context becomes a tab here, popups included; one past the limit is closed at once.
export function adopt(host: TabHost, page: Page, on: TabEvents): Tab | null {
  if (host.tabs.size >= on.maxTabs) {
    host.notes.push(`A page tried to open another tab, past the limit of ${on.maxTabs}; it was closed.`);
    void page.close().catch(() => {});
    return null;
  }
  const tab: Tab = { id: `t${++host.nextTab}`, page, fills: new Map(), armedUntil: 0, secrets: [] };
  host.tabs.set(tab.id, tab);
  if (!host.active || !host.tabs.has(host.active)) host.active = tab.id;
  page.on('dialog', (d) => { host.notes.push(`The page showed a ${d.type()} dialog; ERZA dismissed it.`); void d.dismiss().catch(() => {}); });
  page.on('download', (d) => {
    if (on.download) return on.download(d);
    host.notes.push('A download was cancelled: the ERZA browser keeps downloads only while the file store is on (ACC_WORKFLOW_FILES and ACC_BROWSER_DOWNLOADS).');
    void d.cancel().catch(() => {});
  });
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) { tab.fills.clear(); on.changed(); } });
  page.on('close', () => {
    host.tabs.delete(tab.id);
    if (host.active === tab.id) host.active = [...host.tabs.keys()].at(-1) ?? '';
    on.changed();
  });
  on.changed();
  return tab;
}

export function tabOf(host: TabHost, tabId?: string): Tab {
  const tab = host.tabs.get(tabId || host.active);
  if (!tab) throw new HttpError(tabId ? `There is no tab ${tabId}.` : 'The browser has no open tab.', 404);
  return tab;
}

export async function listTabs(host: TabHost): Promise<BrowserTab[]> {
  return Promise.all([...host.tabs.values()].map(async (t) => ({ tabId: t.id, url: t.page.url(), title: await t.page.title().catch(() => ''), active: t.id === host.active })));
}

export function checkedUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new HttpError('url must be a web address.', 422);
  const why = addressRefusal(raw.trim());
  if (why) throw new HttpError(why, 422);
  return raw.trim();
}

export async function goTo(tab: Tab, url: string, timeoutMs: number): Promise<number | null> {
  const res = await tab.page.goto(url, { timeout: timeoutMs, waitUntil: 'domcontentloaded' });
  return res?.status() ?? null;
}
