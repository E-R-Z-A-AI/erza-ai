import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';


const TARGET_PX = 44;
const TABS = 12;
const call = async (page: Page, method: string, url: string, data?: unknown) =>
  (await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) })).json().catch(() => ({})) as Promise<Record<string, any>>;

let projectId = '';
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  projectId = (await call(page, 'POST', '/api/projects', { name: `A11y screens ${Date.now()}` })).project.id as string;
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await call(page, 'DELETE', `/api/projects/${projectId}`);
  await page.close();
});

const SCREENS: [string, () => string, RegExp][] = [
  ['Home', () => '/#/home', /./],
  ['Chat', () => `/#/sessions/${projectId}`, /./],
  ['Models', () => '/#/models', /^Models$/],
  ['Memory', () => '/#/memory', /^Memory$/],
  ['Permissions', () => `/#/permissions/${projectId}`, /^Permissions$/],
  ['Workflows', () => '/#/workflows', /^Workflows$/],
  ['Inbox', () => '/#/inbox', /^Inbox$/],
  ['Settings', () => '/#/settings', /^Settings$/],
  ['Personas', () => '/#/personas', /^Personas$/],
];

async function open(page: Page, url: string, title: RegExp) {
  await page.goto(url);
  await expect(page.locator('main h1').first()).toHaveText(title);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
}

function structure() {
  const out: string[] = [];
  const main = document.querySelector('main')!;
  const h1 = main.querySelectorAll('h1').length;
  if (h1 !== 1) out.push(`${h1} h1 elements`);
  let last = 1;
  for (const h of main.querySelectorAll('h1,h2,h3,h4,h5,h6')) { const n = Number(h.tagName[1]); if (n > last + 1) out.push(`heading jumps from ${last} to ${n}: ${h.textContent?.trim().slice(0, 40)}`); last = n; }
  const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
  for (const dup of new Set(ids.filter((v, i) => ids.indexOf(v) !== i))) out.push(`duplicate id ${dup}`);
  const visible = (e: Element) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && !e.closest('[aria-hidden=true]'); };
  const named = (e: Element) => {
    if (e.getAttribute('aria-label')?.trim() || e.getAttribute('title')?.trim()) return true;
    const by = e.getAttribute('aria-labelledby');
    if (by && by.split(' ').some((i) => document.getElementById(i)?.textContent?.trim())) return true;
    if (e.textContent?.trim()) return true;
    if ((e as HTMLInputElement).labels?.length && [...(e as HTMLInputElement).labels!].some((l) => l.textContent?.trim())) return true;
    return !!e.closest('label')?.textContent?.trim();
  };
  for (const e of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=switch], [role=tab], [role=radio], [role=menuitem], [role=option], [role=img], [role=progressbar], [role=combobox]')) {
    if (visible(e) && !named(e)) out.push(`no name: ${e.outerHTML.slice(0, 100)}`);
  }
  return out;
}

function smallTargets(min: number) {
  const out: string[] = [];
  const inline = (e: Element) => e.tagName === 'A' && !!e.parentElement && e.parentElement.tagName !== 'LI' && (e.parentElement.textContent ?? '').trim().length > (e.textContent ?? '').trim().length + 3 && getComputedStyle(e).display === 'inline';
  for (const e of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=radio], [role=switch]')) {
    const s = getComputedStyle(e);
    if (s.visibility === 'hidden' || (e as HTMLButtonElement).disabled || e.closest('[aria-hidden=true], .sr-only') || e.matches('.sr-only')) continue;
    const target = (e instanceof HTMLInputElement && (e.type === 'checkbox' || e.type === 'radio') ? e.closest('label') ?? e : e) as HTMLElement;
    const b = target.getBoundingClientRect();
    if (b.width === 0 || b.height === 0 || b.bottom < 0 || b.top > innerHeight * 8) continue;
    if (s.position === 'absolute' && b.width <= 1) continue;
    if (inline(e)) continue;
    if (b.width < min - 0.5 || b.height < min - 0.5) out.push(`${Math.round(b.width)}x${Math.round(b.height)} ${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40) || e.outerHTML.slice(0, 60)}`);
  }
  return out;
}

async function focusRing(page: Page): Promise<string[]> {
  const bad: string[] = [];
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Tab');
  for (let i = 0; i < TABS; i++) {
    const seen = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow !== 'none' && !/^rgba\(0, 0, 0, 0\)/.test(s.boxShadow));
      const wrap = el.closest('label, [data-focus-ring], li, div');
      const within = wrap ? getComputedStyle(wrap) : null;
      const parentRing = !!within && ((within.outlineStyle !== 'none' && parseFloat(within.outlineWidth) > 0) || (within.boxShadow !== 'none'));
      return { ring: ring || (el.matches(':focus-visible') && parentRing), tag: el.outerHTML.slice(0, 90) };
    });
    if (seen && !seen.ring) bad.push(seen.tag);
    await page.keyboard.press('Tab');
  }
  return bad;
}

test.describe('structure at desktop width', () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  for (const [name, url, title] of SCREENS) {
    test(`${name}: every control has a name, headings are in order, ids are unique, focus is visible`, async ({ page }) => {
      await open(page, url(), title);
      expect(await page.evaluate(structure), `${name} structure`).toEqual([]);
      expect(await focusRing(page), `${name} focus ring`).toEqual([]);
    });
  }
});

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const [name, url, title] of SCREENS) {
    test(`${name}: no sideways scroll and every control is at least ${TARGET_PX}px`, async ({ page }) => {
      await open(page, url(), title);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} sideways scroll`).toBeLessThanOrEqual(0);
      expect(await page.evaluate(structure), `${name} structure`).toEqual([]);
      expect(await page.evaluate(smallTargets, TARGET_PX), `${name} small targets`).toEqual([]);
    });
  }
});
