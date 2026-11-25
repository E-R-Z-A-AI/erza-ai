import type { Page } from '@playwright/test';
import { pairedCookie } from '../support/pairing.ts';
import { baseURL } from '../../playwright.config.ts';

// What `erza open` does for a server of a spec's own: the page redeems the one-time link the server printed at start.
export async function pairPage(page: Page, url: string): Promise<void> {
  const { name, value } = await pairedCookie(url);
  await page.context().addCookies([{ name, value, domain: new URL(url).hostname, path: '/', httpOnly: true, secure: false, sameSite: 'Strict' }]);
  await page.goto(`${url}/`);
}

// What the signed-in page sends with a write: its paired cookie rides along from the context, and the Origin says it came from this page.
export const signedIn = (): Record<string, string> => ({ origin: baseURL });
