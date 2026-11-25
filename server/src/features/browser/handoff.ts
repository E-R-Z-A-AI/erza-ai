import { createHash } from 'node:crypto';
import type { BrowserControlRequest } from '../../../../contracts/browser.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError } from '../../shared/http.ts';
import type { BrowserLog } from './action-log.ts';
import type { ControlAction } from './controller.ts';
import { hostOf } from './inspect.ts';
import type { BrowserSessions, LiveBrowser } from './sessions.ts';

const ACTIONS: readonly ControlAction[] = ['take', 'return', 'pause', 'resume'];

const glob = (pattern: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');

const digests = (by: Map<string, string[]>) => new Map([...by].map(([d, list]) => [d, createHash('sha256').update(list.sort().join('\n')).digest('hex')]));
const add = (by: Map<string, string[]>, domain: string, item: string) => by.set(domain, [...(by.get(domain) ?? []), item]);

// Every cookie can be a sign-in, whatever its name: only known trackers and consent banners are left out, and never an HttpOnly or Secure one.
export async function authCookies(b: LiveBrowser, trackers: readonly string[]): Promise<Map<string, string>> {
  const skip = trackers.map(glob);
  const by = new Map<string, string[]>();
  for (const c of (await b.context?.cookies() ?? []).filter((x) => x.httpOnly || x.secure || !skip.some((r) => r.test(x.name)))) add(by, c.domain.replace(/^\./, '').toLowerCase(), `${c.name}=${c.value}`);
  return digests(by);
}

// A site that keeps its sign-in in localStorage sets no cookie: its storage counts too, by host.
export async function authStorage(b: LiveBrowser): Promise<Map<string, string>> {
  const by = new Map<string, string[]>();
  for (const o of (await b.context?.storageState() ?? { origins: [] }).origins) for (const x of o.localStorage) add(by, hostOf(o.origin), `${x.name}=${x.value}`);
  by.delete('');
  return digests(by);
}

// Sites whose cookies are new or changed between two readings.
export const signedInSince = (before: Map<string, string>, after: Map<string, string>): string[] => [...after].filter(([domain, digest]) => before.get(domain) !== digest).map(([domain]) => domain);

export interface HandoffDeps { sessions: BrowserSessions; log: BrowserLog; audit: Audit; trackers: readonly string[] }

const domainList = (v: unknown, name: string): string[] => {
  const list = v === undefined ? [] : v;
  if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) throw new HttpError(`${name} must be a list of domains.`);
  return (list as string[]).map((x) => x.toLowerCase());
};

// What the give-back dialog can offer: open tabs (and their name without www.), where the person typed, and every signed-in site.
const offerable = (b: LiveBrowser): Set<string> => {
  const tabs = [...b.tabs.values()].map((t) => hostOf(t.page.url())).filter(Boolean).flatMap((h) => (h.startsWith('www.') ? [h, h.slice(4)] : [h]));
  return new Set([...tabs, ...(b.handoff?.hosts ?? []), ...b.authority]);
};

// The person takes the browser and gives it back. What they signed in to, and every site they left on "Ask each time", becomes an authority domain the agent asks about.
export async function changeControl(d: HandoffDeps, b: LiveBrowser, body: Record<string, unknown>): Promise<string[]> {
  const action = body.action as ControlAction;
  if (!ACTIONS.includes(action)) throw new HttpError(`action must be one of ${ACTIONS.join(', ')}.`);
  if (typeof body.epoch !== 'number' || !Number.isInteger(body.epoch)) throw new HttpError('epoch must be the whole number the page last saw.');
  const allowDomains = domainList(body.allowDomains, 'allowDomains');
  const askDomains = domainList(body.askDomains, 'askDomains');
  if ((allowDomains.length || askDomains.length) && action !== 'return') throw new HttpError('allowDomains and askDomains go only with return.');
  const handing = action === 'take' || action === 'return';
  const cookies = handing ? await authCookies(b, d.trackers) : null;
  const storage = handing ? await authStorage(b) : null;
  // No await from the change to the new authority: an agent call waiting to run never sees the old one.
  b.control.change(action, body.epoch);
  if (handing && b.pending?.approvalId === null) b.pending = null;
  let fresh: string[] = [];
  const h = b.handoff;
  if (action === 'take') {
    b.pending?.abort.abort();
    b.handoff = { cookies: cookies!, storage: storage!, secretHosts: new Set(), events: 0, hosts: new Set() };
  } else if (action === 'return' && h) {
    const offered = offerable(b);
    const changed = [...signedInSince(h.cookies, cookies!), ...signedInSince(h.storage, storage!)];
    fresh = [...new Set([...changed, ...h.secretHosts, ...askDomains.filter((x) => offered.has(x))])].filter((x) => !b.authority.has(x));
    for (const x of fresh) b.authority.add(x);
    for (const x of allowDomains) if (b.authority.has(x) && !askDomains.includes(x)) b.allowed.add(x);
    b.handoff = null;
    b.handedBack = true;
    b.cookieBase = cookies;
    b.viaAuthority = false;
    await d.log.append(b.id, { actor: 'person', kind: 'takeover', class: 'act', host: null, outcome: 'handed back', detail: `${h.events} input events on ${[...h.hosts].join(', ') || 'no site'}` });
    await d.log.update(b.id, { authority: [...b.authority] });
  }
  if (handing) {
    const allowed = allowDomains.filter((x) => b.allowed.has(x));
    d.audit({ actor: 'person', area: 'browser', action: action === 'take' ? 'browser taken over' : 'browser handed back', projectId: b.projectId, detail: `${b.id}${fresh.length ? ` · asks on ${fresh.join(', ')}` : ''}${allowed.length ? ` · agent may act without asking on ${allowed.join(', ')}` : ''}`, outcome: 'done' });
  }
  d.sessions.touch(b);
  d.sessions.changed(b);
  return fresh;
}

// What the agent is told on its first call after a hand-back: where the browser is, and where to ask.
export async function handbackNote(b: LiveBrowser): Promise<string> {
  const tab = b.tabs.get(b.active);
  return [
    'The person used the browser and handed it back. Take a new snapshot before acting.',
    `Current page: ${tab ? tab.page.url() : 'none'}. Tabs: ${b.tabs.size}.`,
    b.authority.size ? `The person is signed in on: ${[...b.authority].join(', ')}. Anything you do there other than following links and reading asks the person${b.allowed.size ? `, except on ${[...b.allowed].join(', ')}` : ''}.` : '',
  ].filter(Boolean).join('\n');
}
