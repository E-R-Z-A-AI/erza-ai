import { describe, expect, it } from 'vitest';
import { Controller } from '../../server/src/features/browser/controller.ts';
import { changeControl, type HandoffDeps } from '../../server/src/features/browser/handoff.ts';
import { secretFocusHosts } from '../../server/src/features/browser/inspect.ts';
import type { LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { applyInput } from '../../server/src/features/browser/stream.ts';

type Cookie = { name: string; value: string; domain: string };
type Origin = { origin: string; localStorage: { name: string; value: string }[] };

function fakeBrowser(urls: string[] = ['https://shop.example/']) {
  const jar: { cookies: Cookie[]; origins: Origin[] } = { cookies: [], origins: [] };
  const tabs = new Map(urls.map((u, i) => [`t${i + 1}`, { id: `t${i + 1}`, page: { url: () => u }, fills: new Map(), armedUntil: 0 }]));
  const b = {
    id: 'b1', projectId: 'p1', control: new Controller('agent'), authority: new Set<string>(), allowed: new Set<string>(), pending: null, handoff: null, viaAuthority: false, cookieBase: null, tabs, active: 't1',
    context: { cookies: async () => jar.cookies.map((c) => ({ httpOnly: true, secure: true, ...c })), storageState: async () => ({ cookies: [], origins: jar.origins }) },
  } as unknown as LiveBrowser;
  const deps: HandoffDeps = { sessions: { touch: () => {}, changed: () => {} } as never, log: { append: async () => {}, update: async () => {} } as never, audit: () => {}, trackers: [] };
  return { b, jar, deps };
}

describe('the hand-back (spec 44 review M1, M2)', () => {
  it('M1: the moment the agent has the browser again, the new sign-in is already an authority domain', async () => {
    const { b, jar, deps } = fakeBrowser();
    await changeControl(deps, b, { action: 'take', epoch: 0 });
    jar.cookies.push({ name: 'sid', value: '1', domain: 'bank.example' });
    const seen: boolean[] = [];
    const change = b.control.change.bind(b.control);
    b.control.change = (action, epoch) => { const was = change(action, epoch); queueMicrotask(() => seen.push(b.authority.has('bank.example'))); return was; };
    await changeControl(deps, b, { action: 'return', epoch: 1 });
    expect(b.control.controller).toBe('agent');
    expect(seen).toEqual([true]);
  });

  it('M1: a refused give-back (old epoch) changes no authority', async () => {
    const { b, jar, deps } = fakeBrowser();
    await changeControl(deps, b, { action: 'take', epoch: 0 });
    jar.cookies.push({ name: 'sid', value: '1', domain: 'bank.example' });
    await expect(changeControl(deps, b, { action: 'return', epoch: 0, askDomains: ['shop.example'] })).rejects.toThrow(/changed hands/);
    expect([...b.authority]).toEqual([]);
    expect(b.control.controller).toBe('person');
  });

  it('M2: every site left on "Ask each time" is protected, one allowed is not, and an address no tab shows is ignored', async () => {
    const { b, deps } = fakeBrowser(['https://www.shop.example/', 'https://mail.example/']);
    await changeControl(deps, b, { action: 'take', epoch: 0 });
    await changeControl(deps, b, { action: 'return', epoch: 1, askDomains: ['shop.example', 'Mail.Example', 'elsewhere.example'], allowDomains: ['www.shop.example'] });
    expect([...b.authority].sort()).toEqual(['mail.example', 'shop.example']);
    expect([...b.allowed]).toEqual([]);
  });

  it('M2: a site left on "Ask each time" and also listed as allowed still asks', async () => {
    const { b, deps } = fakeBrowser();
    await changeControl(deps, b, { action: 'take', epoch: 0 });
    await changeControl(deps, b, { action: 'return', epoch: 1, askDomains: ['shop.example'], allowDomains: ['shop.example'] });
    expect([...b.authority]).toEqual(['shop.example']);
    expect(b.allowed.has('shop.example')).toBe(false);
  });

  it('M2: askDomains goes only with return and must be a list', async () => {
    const { b, deps } = fakeBrowser();
    await expect(changeControl(deps, b, { action: 'take', epoch: 0, askDomains: ['shop.example'] })).rejects.toThrow(/only with return/);
    await expect(changeControl(deps, b, { action: 'take', epoch: 0, askDomains: 'shop.example' })).rejects.toThrow(/list of domains/);
  });

  it('M2: a sign-in kept only in localStorage counts as a sign-in', async () => {
    const { b, jar, deps } = fakeBrowser();
    jar.origins.push({ origin: 'https://news.example', localStorage: [{ name: 'theme', value: 'dark' }] });
    await changeControl(deps, b, { action: 'take', epoch: 0 });
    jar.origins.push({ origin: 'https://app.example', localStorage: [{ name: 'token', value: 'abc' }] });
    expect(await changeControl(deps, b, { action: 'return', epoch: 1 })).toEqual(['app.example']);
    expect(b.authority.has('app.example')).toBe(true);
    expect(b.authority.has('news.example')).toBe(false);
  });

  it('M2: a password typed inside an iframe marks the iframe site and the page', async () => {
    const frame = (url: string, secret: boolean) => ({ url: () => url, evaluate: async () => secret });
    const page = { url: () => 'https://shop.example/checkout', frames: () => [frame('https://shop.example/checkout', false), frame('https://login.idp.example/frame', true)], keyboard: { insertText: async () => {} } };
    expect(await secretFocusHosts(page as never)).toEqual(['login.idp.example']);
    const b = { handoff: { cookies: new Map(), storage: new Map(), secretHosts: new Set<string>(), events: 0, hosts: new Set<string>() } } as unknown as LiveBrowser;
    await applyInput(b, page as never, [{ t: 'text', text: 'x' }]);
    expect([...b.handoff!.secretHosts].sort()).toEqual(['login.idp.example', 'shop.example']);
  });
});
