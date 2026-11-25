import { describe, expect, it } from 'vitest';
import { authCookies, signedInSince } from '../../server/src/features/browser/handoff.ts';
import type { LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const trackers = loadConfig({}).browserTrackerCookies;
type Jar = { name: string; value: string; domain: string; httpOnly?: boolean; secure?: boolean }[];
const browser = (jar: () => Jar) => ({ context: { cookies: async () => jar().map((c) => ({ httpOnly: false, secure: false, ...c })) } }) as unknown as LiveBrowser;

describe('which cookie changes mean a site signed in', () => {
  it('any new or changed cookie, whatever its name, except trackers and consent banners', async () => {
    let jar: Jar = [{ name: '_ga', value: '1', domain: '.news.example' }];
    const b = browser(() => jar);
    const before = await authCookies(b, trackers);
    jar = [
      { name: '_ga', value: '2', domain: '.news.example' },
      { name: 'OptanonConsent', value: 'x', domain: '.news.example' },
      { name: 'PHPSESSID', value: 'a', domain: 'shop.example' },
      { name: 'JSESSIONID', value: 'b', domain: 'bank.example' },
      { name: 'ESTSAUTHPERSISTENT', value: 'c', domain: '.login.microsoftonline.com' },
      { name: '__Secure-1PSID', value: 'd', domain: '.google.com' },
      { name: 'li_at', value: 'e', domain: '.linkedin.com' },
      { name: 'c_user', value: 'f', domain: '.facebook.com' },
      { name: '.AspNetCore.Cookies', value: 'g', domain: 'app.example' },
      { name: 'q8Zr', value: 'h', domain: 'odd.example' },
    ];
    expect(signedInSince(before, await authCookies(b, trackers)).sort()).toEqual(['app.example', 'bank.example', 'facebook.com', 'google.com', 'linkedin.com', 'login.microsoftonline.com', 'odd.example', 'shop.example']);
  });

  it('a tracker name still counts when the cookie is HttpOnly or Secure', async () => {
    let jar: Jar = [];
    const b = browser(() => jar);
    const before = await authCookies(b, trackers);
    jar = [{ name: '_gid', value: 'x', domain: 'a.example', httpOnly: true }, { name: 'consent', value: 'y', domain: 'b.example', secure: true }, { name: '_fbp', value: 'z', domain: 'c.example' }];
    expect(signedInSince(before, await authCookies(b, trackers)).sort()).toEqual(['a.example', 'b.example']);
  });
});
