import type { Locator, Page } from 'playwright-core';
import type { ElementFacts } from './classify.ts';

// The scripts below run in the page, where the DOM exists; the server is compiled without it.
declare const document: any;
declare const location: any;
type Element = any;
type HTMLElement = any;
type HTMLFormElement = any;
type HTMLInputElement = any;
type HTMLAnchorElement = any;

// What the agent typed in each frame of a tab, by the frame's host.
export type Fills = Map<string, { personal: boolean; text: boolean }>;

interface Raw { field: boolean; href: string; tag: string; type: string; autocomplete: string; role: string; label: string; editable: boolean; search: boolean; link: boolean; submit: boolean; button: boolean; form: string; card: boolean }

// Fixed scripts written by ERZA; nothing the model or a tool input says runs in the page.
const FACTS = (el: Element): Raw => {
  const h = el as HTMLElement & { form?: HTMLFormElement | null; type?: string };
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute('type') ?? (tag === 'input' ? 'text' : '')).toLowerCase();
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  const form = h.form ?? el.closest('form');
  const formKey = form ? String(Array.prototype.indexOf.call(document.forms, form)) : 'page';
  const card = form ? Array.from(form.querySelectorAll('[autocomplete]')).some((f: Element) => (f.getAttribute('autocomplete') ?? '').toLowerCase().trim().startsWith('cc-')) : false;
  // A plain link goes to another page and has no handler of its own; anything else is treated as a button.
  const href = tag === 'a' ? String((el as HTMLAnchorElement).href ?? '') : '';
  const link = /^https?:/i.test(href) && !el.hasAttribute('download') && !el.hasAttribute('onclick') && role !== 'button' && href.split('#')[0] !== String(location.href).split('#')[0];
  const submit = !!form && ((tag === 'button' && (type === '' || type === 'submit')) || (tag === 'input' && (type === 'submit' || type === 'image')));
  const button = tag === 'button' || role === 'button' || (tag === 'input' && ['button', 'submit', 'image'].includes(type));
  const search = type === 'search' || role === 'searchbox' || role === 'combobox' || (form?.getAttribute('role') ?? '').toLowerCase() === 'search' || !!el.closest('[role=search]');
  // A field's label never comes from its value: that is what the agent or the person typed.
  const field = (tag === 'input' && !['button', 'submit', 'reset', 'image'].includes(type)) || tag === 'textarea' || tag === 'select';
  const label = (field ? el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('title') : h.innerText || (el as HTMLInputElement).value || el.getAttribute('aria-label') || el.getAttribute('title')) ?? '';
  return { tag, type, autocomplete: (el.getAttribute('autocomplete') ?? '').toLowerCase().trim(), role, label: String(label).replace(/\s+/g, ' ').trim().slice(0, 200), editable: tag === 'textarea' || h.isContentEditable || (tag === 'input' && ['text', 'email', 'url', 'tel', ''].includes(type)), search, link, submit, button, form: formKey, card, href: link ? href : '', field };
};

const PASSWORDS = () => Array.from(document.querySelectorAll('input[type=password]')).map((i: Element) => (i as HTMLInputElement).value).filter((v: string) => v.length > 0);
const FOCUS_SECRET = () => {
  const a = document.activeElement as HTMLInputElement | null;
  return !!a && (a.type === 'password' || ['current-password', 'new-password', 'one-time-code'].includes((a.getAttribute('autocomplete') ?? '').toLowerCase()));
};

const hostOf = (url: string) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
// Per frame, not per form: a page can send what was typed in one form from a button anywhere in the frame.
const fillKey = (frameUrl: string) => hostOf(frameUrl);

// A key press with nothing focused: it lands on the page itself.
export const NO_ELEMENT: ElementFacts & { fillKey: string } = { tag: 'body', type: '', autocomplete: '', role: '', label: '', editable: false, search: false, link: false, href: '', submits: false, form: { card: false, fills: { personal: false, text: false } }, frameHost: '', fillKey: '' };

// Page text in a question to the person: short, on one line, without anything that could pass for ERZA's own words.
export function labelText(text: string, max: number): string {
  const clean = text.replace(/[\p{Cc}\p{Cf}[\]<>"]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

// Facts for one element, or null when they cannot be read: the caller classes that as sensitive.
export async function elementFacts(target: Locator, fills: Fills): Promise<(ElementFacts & { fillKey: string }) | null> {
  try {
    const raw = await target.evaluate(FACTS);
    const frameUrl = await target.evaluate(() => location.href);
    const key = fillKey(frameUrl);
    const filled = fills.get(key) ?? { personal: false, text: false };
    // Once the agent wrote text or personal data in this frame, any click that is not a plain link or a field may send it.
    const submits = raw.submit || ((filled.personal || filled.text) && !raw.link && !raw.field);
    return { tag: raw.tag, type: raw.type, autocomplete: raw.autocomplete, role: raw.role, label: raw.label, editable: raw.editable, search: raw.search, link: raw.link, href: raw.href, submits, form: { card: raw.card, fills: filled }, frameHost: hostOf(frameUrl), fillKey: key };
  } catch { return null; }
}

async function passwordValues(page: Page): Promise<string[]> {
  const all = await Promise.all(page.frames().map((f) => f.evaluate(PASSWORDS).catch(() => [] as string[])));
  return all.flat();
}

export const maskSecrets = (text: string, values: readonly string[]): string => values.filter(Boolean).reduce((t, v) => t.replace(new RegExp(escape(v), 'g'), '••••'), text);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The page's accessibility tree with a ref for each element; values of password fields never appear, even if the browser shows them.
// hidden: more values never shown, such as a saved sign-in ERZA typed into the page.
export async function snapshot(page: Page, chars: number, hidden: readonly string[] = []): Promise<{ text: string; truncated: boolean }> {
  const tree = await page.ariaSnapshot({ mode: 'ai' });
  const text = maskSecrets(tree, [...await passwordValues(page), ...hidden]);
  return { text: text.slice(0, chars), truncated: text.length > chars };
}

const TEXT = (root: Element) => (root as HTMLElement).innerText ?? root.textContent ?? '';
const LINKS = (root: Element) => Array.from(root.querySelectorAll('a[href]')).map((a: Element) => `${((a as HTMLElement).innerText || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()} -> ${(a as HTMLAnchorElement).href}`).join('\n');
const TABLES = (root: Element) => Array.from(root.querySelectorAll('table')).map((t: Element) => Array.from(t.querySelectorAll('tr')).map((r: Element) => Array.from(r.querySelectorAll('th,td')).map((c: Element) => (c as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).join(' | ')).join('\n')).join('\n\n');

export async function extract(page: Page, what: 'text' | 'links' | 'tables', target: Locator | null, chars: number, hidden: readonly string[] = []): Promise<{ text: string; truncated: boolean }> {
  const fn = what === 'links' ? LINKS : what === 'tables' ? TABLES : TEXT;
  const text = maskSecrets(target ? await target.evaluate(fn) : await page.locator('body').evaluate(fn), [...await passwordValues(page), ...hidden]);
  return { text: text.slice(0, chars), truncated: text.length > chars };
}

export async function fullPageClip(page: Page, maxHeight: number, width: number): Promise<{ x: number; y: number; width: number; height: number }> {
  const tall = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0)).catch(() => maxHeight);
  return { x: 0, y: 0, width, height: Math.max(1, Math.min(Number.isFinite(tall) ? tall : maxHeight, maxHeight)) };
}

// Every frame is asked: a sign-in form inside an iframe has its own focused element.
export async function secretFocusHosts(page: Page): Promise<string[]> {
  const hits = await Promise.all(page.frames().map(async (f) => ((await f.evaluate(FOCUS_SECRET).catch(() => false)) ? hostOf(f.url()) : '')));
  return hits.filter(Boolean);
}
export { fillKey, hostOf };
