import { describe, expect, it } from 'vitest';
import { crossSiteWrite } from '../../server/src/features/browser/classify.ts';
import { Controller } from '../../server/src/features/browser/controller.ts';
import { BrowserSessions, type LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

function setup(answer = false) {
  const asked: string[] = [];
  const sessions = new BrowserSessions({
    config: loadConfig({}), audit: () => {}, changed: () => {}, privateHosts: () => [], policy: async () => ({ refusal: null, refuse: () => null }),
    log: { append: async () => {} } as never,
    ask: (_o, summary) => { asked.push(summary); return { approvalId: `a${asked.length}`, decision: Promise.resolve({ allow: answer, reason: '' }) }; },
  });
  const mainFrame = { url: () => 'https://news.example/', page: () => page };
  const page = { mainFrame: () => mainFrame };
  const b = { id: 'b1', projectId: 'p1', owner: { kind: 'session', id: 's1' }, status: 'open', control: new Controller('agent'), authority: new Set(['bank.example']), allowed: new Set<string>(), pending: null, tabs: new Map([['t1', { id: 't1', page, fills: new Map(), armedUntil: Date.now() + 60_000 }]]), watchers: new Set() } as unknown as LiveBrowser;
  const send = async (method: string, url: string, opts: { nav?: boolean; frameUrl?: string } = {}) => {
    const frame = opts.frameUrl ? { url: () => opts.frameUrl!, page: () => page } : mainFrame;
    let outcome = '';
    const route = { request: () => ({ method: () => method, url: () => url, isNavigationRequest: () => opts.nav ?? false, frame: () => frame }), continue: async () => { outcome = 'continued'; }, abort: async () => { outcome = 'aborted'; } };
    await (sessions as unknown as { screenNavigation: (b: LiveBrowser, r: unknown) => Promise<void> }).screenNavigation(b, route);
    return outcome;
  };
  return { b, send, asked };
}

describe('writes into a signed-in site from another site (spec 44 review M3)', () => {
  it('names the domain only for a frame outside it and a domain not allowed', () => {
    expect(crossSiteWrite('api.bank.example', 'news.example', ['bank.example'], [])).toBe('bank.example');
    expect(crossSiteWrite('api.bank.example', 'www.bank.example', ['bank.example'], [])).toBeNull();
    expect(crossSiteWrite('api.bank.example', '', ['bank.example'], [])).toBe('bank.example');
    expect(crossSiteWrite('api.bank.example', 'news.example', ['bank.example'], ['bank.example'])).toBeNull();
    expect(crossSiteWrite('other.example', 'news.example', ['bank.example'], [])).toBeNull();
  });

  it('a fetch POST from another site, while a tab is armed, asks; refused, it is aborted', async () => {
    const { send, asked } = setup(false);
    expect(await send('POST', 'https://bank.example/transfer')).toBe('aborted');
    expect(asked[0]).toMatch(/news\.example.*sending data to bank\.example/);
  });

  it('a PUT from an iframe of another site and a page-load POST ask too; allowed, they go through', async () => {
    const { send, asked } = setup(true);
    expect(await send('PUT', 'https://bank.example/x', { frameUrl: 'https://ads.example/f' })).toBe('continued');
    expect(await send('POST', 'https://bank.example/x', { nav: true })).toBe('continued');
    expect(asked).toHaveLength(2);
  });

  it('a GET, a write from the signed-in site itself, and a write to another site go through without asking', async () => {
    const { send, asked } = setup(false);
    expect(await send('GET', 'https://bank.example/x')).toBe('continued');
    expect(await send('POST', 'https://bank.example/x', { frameUrl: 'https://www.bank.example/' })).toBe('continued');
    expect(await send('POST', 'https://news.example/like')).toBe('continued');
    expect(asked).toEqual([]);
  });

  it('while paused it still asks; while the person drives it does not', async () => {
    const { b, send, asked } = setup(false);
    b.control.change('pause', 0);
    expect(await send('POST', 'https://bank.example/x')).toBe('aborted');
    b.control.change('take', 1);
    expect(await send('POST', 'https://bank.example/x')).toBe('continued');
    expect(asked).toHaveLength(1);
  });
});
