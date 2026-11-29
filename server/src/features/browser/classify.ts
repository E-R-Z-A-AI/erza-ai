import type { BrowserActionClass } from '../../../../contracts/browser.ts';

export const BROWSER_VERBS = ['open', 'navigate', 'snapshot', 'extract', 'screenshot', 'scroll', 'wait', 'tabs', 'click', 'type', 'press', 'select', 'ask-person', 'close', 'sign-in', 'upload'] as const;
export type BrowserVerb = (typeof BROWSER_VERBS)[number];
const ACTING: readonly BrowserVerb[] = ['click', 'type', 'press', 'select'];

// What a fixed ERZA script read from the element and its page; nothing here comes from the model.
// fills: what the agent typed into the element's form (or the page, outside a form) before this action.
export interface ElementFacts {
  tag: string;
  type: string;
  autocomplete: string;
  role: string;
  label: string;
  editable: boolean;
  search: boolean;
  link: boolean;
  href: string;
  submits: boolean;
  form: { card: boolean; fills: { personal: boolean; text: boolean } };
  frameHost: string;
}

export interface ClassifyInput {
  verb: BrowserVerb;
  url?: string;
  pageHost: string;
  // undefined for verbs without an element; null when the facts could not be read.
  element?: ElementFacts | null;
  // Whether the text the agent types now carries personal data, and submits with it.
  typing?: { personal: boolean; submit: boolean };
  authority: readonly string[];
  allowed: readonly string[];
  guardOffSite?: boolean;
  payHosts: readonly string[];
  payWords: readonly string[];
}

export type Rule = 'R0' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7' | 'R8' | 'R9';
// follow: on a signed-in site a plain link is opened as a page load, so no script of the page runs with the click.
export interface Verdict { class: BrowserActionClass; rule: Rule; reason: string; domain?: string; follow?: string }

const SECRET_FIELDS = ['current-password', 'new-password', 'one-time-code'];
export const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

// A refusal for any address the browser must never be pointed at.
export function addressRefusal(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return `${raw.slice(0, 80)} is not a full web address (https://...).`; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `${url.protocol} addresses are never opened in the ERZA browser; use http or https.`;
  if (url.username || url.password) return 'An address with a user name or password in it is never opened.';
  return null;
}

// Where a sign-in page sends the browser on to after signing in (OAuth, SAML, WS-Fed and common return parameters).
const RETURN_PARAMS = ['redirect_uri', 'redirect_url', 'redirect', 'return_to', 'returnto', 'return_url', 'returnurl', 'continue', 'next', 'callback', 'wreply', 'service', 'goto', 'ru', 'relaystate'];

// A sign-in hand-off: an address on a signed-in site that sends the browser on to another site, with the person's sign-in.
export function handOff(raw: string, authority: readonly string[], allowed: readonly string[]): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  const domain = authority.find((d) => under(url.hostname.toLowerCase(), d));
  if (!domain || allowed.includes(domain)) return null;
  for (const [key, value] of url.searchParams) {
    if (!RETURN_PARAMS.includes(key.toLowerCase())) continue;
    try { if (!under(new URL(value).hostname.toLowerCase(), domain)) return domain; } catch { /* a path on the same site */ }
  }
  return null;
}

// The signed-in domain a request writes into from a frame outside it, unless the person allowed acting there.
export function crossSiteWrite(host: string, frameHost: string, authority: readonly string[], allowed: readonly string[]): string | null {
  const domain = authority.find((d) => under(host, d));
  return domain && !allowed.includes(domain) && !under(frameHost, domain) ? domain : null;
}

// Once a signed-in page can have been read, an address that could carry its content out asks.
function leavesSignedIn(raw: string, authority: readonly string[], allowed: readonly string[], withQuery = true): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const domain = authority.find((d) => under(host, d));
  if (domain) return allowed.includes(domain) || !withQuery || !url.search ? null : `this address on ${domain}, where the person is signed in, carries a query that could hold what the agent read`;
  return allowed.some((d) => under(host, d)) ? null : `this leaves the sites where the person is signed in for ${host}, and the agent may have read them`;
}

const verdict = (cls: BrowserActionClass, rule: Rule, reason: string, domain?: string): Verdict => ({ class: cls, rule, reason, ...(domain ? { domain } : {}) });

// The first rule that applies decides (spec 44, §2.5). A fact that is missing classifies as sensitive.
export function classify(i: ClassifyInput): Verdict {
  if (i.url !== undefined) {
    const refused = addressRefusal(i.url);
    if (refused) return verdict('refused', 'R0', refused);
    const from = handOff(i.url, i.authority, i.allowed);
    if (from) return verdict('sensitive', 'R3', `this hands the person's sign-in on ${from} on to another site`);
  }
  if (i.guardOffSite && i.url !== undefined && (i.verb === 'navigate' || i.verb === 'open')) {
    const why = leavesSignedIn(i.url, i.authority, i.allowed);
    if (why) return verdict('sensitive', 'R3', why);
  }
  if (!ACTING.includes(i.verb)) return verdict('read', 'R9', 'reading and moving around');
  const e = i.element;
  if (!e) return verdict('sensitive', 'R7', 'ERZA could not read what this element is, so it asks');
  const typesHere = i.verb === 'type' || i.verb === 'press';
  if (typesHere && (e.type === 'password' || SECRET_FIELDS.includes(e.autocomplete))) {
    return verdict('refused', 'R1', 'the agent never types into a password or one-time code field; call browser_ask_person so the person signs in');
  }
  if (e.type === 'file') return verdict('refused', 'R6', 'a file field takes only browser_upload, with a file this browser downloaded, after the person agrees');
  const submits = e.submits || (i.typing?.submit ?? false);
  const label = words(e.label);
  const host = e.frameHost || i.pageHost;
  if (e.autocomplete.startsWith('cc-') || (submits && e.form.card) || i.payHosts.some((h) => under(host, h)) || (i.verb === 'click' && i.payWords.some((w) => label.includes(words(w))))) {
    return verdict('sensitive', 'R2', 'this looks like a payment');
  }
  if (i.guardOffSite && i.verb === 'click' && e.link && e.href && !addressRefusal(e.href) && i.authority.some((d) => under(i.pageHost, d) || under(host, d))) {
    const why = leavesSignedIn(e.href, i.authority, i.allowed, false);
    if (why) return verdict('sensitive', 'R3', why);
  }
  const domain = i.authority.find((d) => under(i.pageHost, d) || under(host, d));
  if (domain && !i.allowed.includes(domain)) {
    if (i.verb === 'click' && e.link && e.href && !addressRefusal(e.href) && !handOff(e.href, i.authority, i.allowed)) return { ...verdict('act', 'R3', 'following a plain link where the person signed in'), follow: e.href };
    return verdict('sensitive', 'R3', `the person signed in to ${domain} in this browser`, domain);
  }
  if (i.verb === 'type' && i.typing?.personal) return verdict('sensitive', 'R4', 'the agent is typing personal data');
  if (submits && (e.form.fills.personal || i.typing?.personal)) return verdict('sensitive', 'R4', 'this sends personal data the agent typed');
  if (submits && !e.search && (e.form.fills.text || (i.verb === 'type' && e.editable))) return verdict('sensitive', 'R5', 'this posts or sends a message the agent wrote');
  return verdict('act', 'R8', 'an ordinary click or entry');
}
