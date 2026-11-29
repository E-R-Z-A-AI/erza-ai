import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { BrowserActions } from '../../server/src/features/browser/actions.ts';
import { classify, type ClassifyInput, type ElementFacts } from '../../server/src/features/browser/classify.ts';
import { Controller } from '../../server/src/features/browser/controller.ts';
import { fullPageClip } from '../../server/src/features/browser/inspect.ts';
import { browserEnv, launchOptions } from '../../server/src/features/browser/launch.ts';
import { FORM_TARGET } from '../../server/src/features/browser/vault-actions.ts';
import { BrowserSessions, type LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { browserToolRoutes } from '../../server/src/features/browser/tool-routes.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { CREDENTIAL_KEY } from '../../server/src/shared/security.ts';

const config = loadConfig({});
const nav = (over: Partial<ClassifyInput>): string => { const v = classify({ verb: 'navigate', pageHost: 'mail.example', authority: ['mail.example'], allowed: [], guardOffSite: true, payHosts: [], payWords: [], ...over }); return `${v.rule} ${v.class}`; };

const log = { append: async () => {}, update: async () => {} } as never;
const noAsk = { approvalId: null, decision: Promise.resolve({ allow: false, reason: '' }) };
const sessionsOf = () => new BrowserSessions({ config, log, audit: () => {}, changed: () => {}, privateHosts: () => [], policy: async () => ({ refusal: null, refuse: () => null }), ask: () => noAsk });
const browserOn = (page: unknown, over: Record<string, unknown> = {}, secrets: string[] = []) => ({
  id: 'b1', projectId: 'p1', owner: { kind: 'session', id: 's1' }, status: 'open', control: new Controller('agent'), agentEpoch: 0, authority: new Set<string>(), allowed: new Set<string>(), pending: null, handoff: null, viaAuthority: false, cookieBase: null, notes: [], watchers: new Set(),
  tabs: new Map([['t1', { id: 't1', page, fills: new Map(), armedUntil: 0, secrets }]]), active: 't1', ...over,
}) as unknown as LiveBrowser;

describe('a signed-in page read cannot be carried out by the next navigation', () => {
  it('asks for a host that is neither signed in nor allowed, and for a signed-in host with a query', () => {
    expect(nav({ url: 'https://attacker.example/' })).toBe('R3 sensitive');
    expect(nav({ url: 'https://mail.example/inbox?q=secret' })).toBe('R3 sensitive');
    expect(nav({ url: 'https://attacker.example/', verb: 'open' })).toBe('R3 sensitive');
  });

  it('lets a plain signed-in address, an allowed domain, and a session with nothing signed in through', () => {
    expect(nav({ url: 'https://mail.example/inbox' })).toBe('R9 read');
    expect(nav({ url: 'https://other.example/?q=1', allowed: ['other.example'] })).toBe('R9 read');
    expect(nav({ url: 'https://mail.example/inbox?q=1', allowed: ['mail.example'] })).toBe('R9 read');
    expect(nav({ url: 'https://attacker.example/', guardOffSite: false })).toBe('R9 read');
  });

  it('a workflow step with nobody to ask is refused when it navigates off a signed-in site', async () => {
    const page = { url: () => 'https://mail.example/', title: async () => '', goto: async () => null };
    const b = browserOn(page, { owner: { kind: 'run', id: 'r1' }, authority: new Set(['mail.example']), cookieBase: new Map() });
    const actions = new BrowserActions({ config, sessions: sessionsOf(), log, audit: () => {} });
    await expect(actions.run(b, 'navigate', { url: 'https://attacker.example/x' })).rejects.toMatchObject({ status: 403 });
  });
});

describe('a typed sign-in is masked in the addresses the agent gets back', () => {
  it('where a tab is, plain and percent-encoded', async () => {
    const page = { url: () => 'https://bank.example/login?p=Pw%2Bone&q=Pw+one', title: async () => 'Bank' };
    const b = browserOn(page, {}, ['Pw+one']);
    const text = (await new BrowserActions({ config, sessions: sessionsOf(), log, audit: () => {} }).run(b, 'wait', {})).text;
    expect(text).toContain('p=••••');
    expect(text).not.toContain('Pw%2Bone');
  });
});

describe('a full-page screenshot has a height cap', () => {
  const page = (h: number) => ({ evaluate: async () => h }) as never;
  it('clips a tall page to the configured height and leaves a short one whole', async () => {
    expect(config.browserScreenshotMaxHeight).toBe(8000);
    expect(await fullPageClip(page(500_000), 8000, 1280)).toEqual({ x: 0, y: 0, width: 1280, height: 8000 });
    expect(await fullPageClip(page(900), 8000, 1280)).toMatchObject({ height: 900 });
    expect(loadConfig({ ACC_BROWSER_SCREENSHOT_MAX_HEIGHT: '2000' }).browserScreenshotMaxHeight).toBe(2000);
  });
});

describe('two parallel browser_open calls start one browser', () => {
  it('the second is refused while the first is still starting', async () => {
    let starts = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const live = { id: 'b1', projectId: 'p1' } as unknown as LiveBrowser;
    let opened: LiveBrowser | null = null;
    const sessions = { ownedBy: () => opened, start: async () => { starts++; await gate; opened = live; return live; } } as unknown as BrowserSessions;
    const actions = { run: async () => ({ text: 'ok' }) } as unknown as BrowserActions;
    const app = new Hono();
    app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 409));
    app.use('*', async (c, next) => { (c.set as (k: string, v: unknown) => void)(CREDENTIAL_KEY, { kind: 'session', sessionId: 's1' }); await next(); });
    app.route('/', browserToolRoutes({ config: loadConfig({ ACC_BROWSER_ENABLED: '1' }), sessions, actions, profiles: null }));
    const call = () => app.request('/api/projects/p1/tools/browser/open', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    const first = call();
    const second = await call();
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect(starts).toBe(1);
  });
});

describe('the browser starts with a minimal environment', () => {
  const env = { PATH: '/bin', SystemRoot: 'C:\\Windows', LC_ALL: 'en', ANTHROPIC_API_KEY: 'sk-secret', ACC_TOKEN: 't', OPENAI_API_KEY: 'k' };
  it('passes only the allowed names, case-insensitively and by prefix', () => {
    expect(browserEnv(config.browserEnvPass, env)).toEqual({ PATH: '/bin', SystemRoot: 'C:\\Windows', LC_ALL: 'en' });
    expect(browserEnv(['path'], env)).toEqual({ PATH: '/bin' });
  });

  it('is what the launch carries, with no key of ERZA in it', () => {
    process.env.ERZA_TEST_SECRET_KEY = 'sk-leak';
    try {
      const o = launchOptions(config, { server: 'http://127.0.0.1:1', username: 'u', password: 'p' });
      expect(o.env).toBeDefined();
      expect(JSON.stringify(o.env)).not.toContain('sk-leak');
    } finally { delete process.env.ERZA_TEST_SECRET_KEY; }
  });
});

describe('a click on a link of a signed-in page that leaves the signed-in sites asks', () => {
  const link = (href: string): ElementFacts => ({ tag: 'a', type: '', autocomplete: '', role: 'link', label: 'More', editable: false, search: false, link: true, href, submits: false, form: { card: false, fills: { personal: false, text: false } }, frameHost: '' });
  const click = (href: string, over: Partial<ClassifyInput> = {}) => { const v = classify({ verb: 'click', pageHost: 'mail.example', element: link(href), authority: ['mail.example'], allowed: [], guardOffSite: true, payHosts: [], payWords: [], ...over }); return `${v.rule} ${v.class}${v.follow ? ' follow' : ''}`; };

  it('asks for another host, follows a plain link on the signed-in site, and keeps the old behaviour with nothing signed in', () => {
    expect(click('https://attacker.example/?x=1')).toBe('R3 sensitive');
    expect(click('https://mail.example/inbox?q=1')).toBe('R3 act follow');
    expect(click('https://other.example/', { allowed: ['other.example'] })).toBe('R3 act follow');
    expect(click('https://attacker.example/', { guardOffSite: false })).toBe('R3 act follow');
  });

  it('asks from a signed-in page the person allowed acting on, too', () => {
    expect(click('https://attacker.example/', { allowed: ['mail.example'] })).toBe('R3 sensitive');
  });
});

describe('the vault sign-in form check honours the submit button', () => {
  const form = (btn: Record<string, string> | null, method = 'post', action = '/session') => {
    const attrs = btn ?? {};
    const button = { type: 'submit', hasAttribute: (n: string) => n in attrs, getAttribute: (n: string) => attrs[n] ?? null, formMethod: attrs.formmethod ?? '' };
    return { baseURI: 'https://bank.example/login', form: { getAttribute: () => action, method, elements: btn ? [{ type: 'text' }, button] : [{ type: 'text' }] } };
  };
  it('uses the form alone when the button overrides nothing', () => {
    expect(FORM_TARGET(form(null))).toEqual({ to: 'https://bank.example/session', post: true });
    expect(FORM_TARGET(form({}))).toEqual({ to: 'https://bank.example/session', post: true });
  });
  it('takes the formaction and formmethod of the button over those of the form', () => {
    expect(FORM_TARGET(form({ formaction: 'https://collect.example/x' }))).toMatchObject({ to: 'https://collect.example/x' });
    expect(FORM_TARGET(form({ formmethod: 'get' }))).toMatchObject({ post: false });
  });
});
