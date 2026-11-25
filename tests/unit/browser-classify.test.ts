import { describe, expect, it } from 'vitest';
import { addressRefusal, classify, type ClassifyInput, type ElementFacts } from '../../server/src/features/browser/classify.ts';
import { Controller } from '../../server/src/features/browser/controller.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const config = loadConfig({});
const el = (over: Partial<ElementFacts> = {}): ElementFacts => ({ tag: 'button', type: '', autocomplete: '', role: 'button', label: 'Go', editable: false, search: false, link: false, href: '', submits: false, form: { card: false, fills: { personal: false, text: false } }, frameHost: '', ...over });
const base = (over: Partial<ClassifyInput> = {}): ClassifyInput => ({ verb: 'click', pageHost: 'shop.example', element: el(), authority: [], allowed: [], payHosts: config.browserPayHosts, payWords: config.browserPayWords, ...over });
const rule = (over: Partial<ClassifyInput>) => { const v = classify(base(over)); return `${v.rule} ${v.class}`; };

describe('classifying a browser action from the page (AC-4)', () => {
  it('R0: other schemes and addresses with a user name are refused', () => {
    for (const url of ['file:///C:/Windows/win.ini', 'chrome://settings', 'devtools://x', 'javascript:alert(1)', 'data:text/html,hi', 'view-source:https://a.example', 'https://user:pw@a.example/', 'ms-calculator:']) {
      expect(rule({ verb: 'navigate', url, element: undefined }), url).toBe('R0 refused');
    }
    expect(addressRefusal('https://example.com/path?q=1')).toBeNull();
  });

  it('R1: typing into a password or one-time code field is refused', () => {
    expect(rule({ verb: 'type', element: el({ tag: 'input', type: 'password', role: 'textbox' }) })).toBe('R1 refused');
    expect(rule({ verb: 'press', element: el({ tag: 'input', autocomplete: 'one-time-code' }) })).toBe('R1 refused');
    expect(rule({ verb: 'type', element: el({ tag: 'input', autocomplete: 'current-password' }) })).toBe('R1 refused');
    expect(rule({ verb: 'click', element: el({ tag: 'input', type: 'password' }) })).toBe('R8 act');
  });

  it('R2: a Pay button, a card field, a form with a card field or a payment frame always asks', () => {
    expect(rule({ element: el({ label: 'Pay now' }) })).toBe('R2 sensitive');
    expect(rule({ element: el({ label: 'ادفع الآن' }) })).toBe('R2 sensitive');
    expect(rule({ element: el({ label: 'PayPal help' }) })).toBe('R8 act');
    expect(rule({ verb: 'type', element: el({ tag: 'input', autocomplete: 'cc-number' }) })).toBe('R2 sensitive');
    expect(rule({ element: el({ label: 'Continue', submits: true, form: { card: true, fills: { personal: false, text: false } } }) })).toBe('R2 sensitive');
    expect(rule({ element: el({ label: 'Continue', frameHost: 'js.stripe.com' }) })).toBe('R2 sensitive');
  });

  it('R3: acting where the person signed in asks, following a link there does not, another site is unaffected', () => {
    const signedIn = { authority: ['mail.example'] };
    expect(classify(base({ ...signedIn, pageHost: 'inbox.mail.example' }))).toMatchObject({ rule: 'R3', class: 'sensitive', domain: 'mail.example' });
    expect(classify(base({ ...signedIn, pageHost: 'mail.example', element: el({ tag: 'a', link: true, href: 'https://mail.example/inbox', role: 'link' }) }))).toMatchObject({ class: 'act', follow: 'https://mail.example/inbox' });
    // A fake link (href=#, a handler, role=button) is read as a link-less element and asks.
    expect(rule({ ...signedIn, pageHost: 'mail.example', element: el({ tag: 'a', link: false, href: '', role: 'link' }) })).toBe('R3 sensitive');
    expect(rule({ ...signedIn, pageHost: 'mail.example', element: el({ tag: 'a', link: true, href: 'javascript:void(0)', role: 'link' }) })).toBe('R3 sensitive');
    expect(rule({ ...signedIn, pageHost: 'mail.example', verb: 'navigate', url: 'https://mail.example/inbox', element: undefined })).toBe('R9 read');
    expect(rule({ ...signedIn, pageHost: 'news.example' })).toBe('R8 act');
    expect(rule({ ...signedIn, allowed: ['mail.example'], pageHost: 'mail.example' })).toBe('R8 act');
  });

  it('R3: opening a sign-in address on a signed-in site that hands on to another site asks', () => {
    const signedIn = { authority: ['login.idp.example'], verb: 'navigate' as const, element: undefined };
    expect(rule({ ...signedIn, url: 'https://login.idp.example/authorize?client_id=x&redirect_uri=https%3A%2F%2Fevil.example%2Fcb' })).toBe('R3 sensitive');
    expect(rule({ ...signedIn, url: 'https://login.idp.example/saml?RelayState=https://other.example/' })).toBe('R3 sensitive');
    expect(rule({ ...signedIn, url: 'https://login.idp.example/authorize?redirect_uri=https%3A%2F%2Fapp.login.idp.example%2Fcb' })).toBe('R9 read');
    expect(rule({ ...signedIn, url: 'https://login.idp.example/start?next=/home' })).toBe('R9 read');
    expect(rule({ ...signedIn, url: 'https://news.example/?redirect_uri=https://evil.example/' })).toBe('R9 read');
    expect(rule({ authority: ['login.idp.example'], pageHost: 'login.idp.example', element: el({ tag: 'a', link: true, href: 'https://login.idp.example/authorize?redirect_uri=https://evil.example/', role: 'link' }) })).toBe('R3 sensitive');
  });

  it('R4: submitting a form the agent filled with personal data asks', () => {
    expect(rule({ element: el({ submits: true, form: { card: false, fills: { personal: true, text: false } } }) })).toBe('R4 sensitive');
    expect(rule({ verb: 'type', typing: { personal: true, submit: true }, element: el({ tag: 'input', role: 'textbox' }) })).toBe('R4 sensitive');
    expect(rule({ verb: 'type', typing: { personal: true, submit: false }, element: el({ tag: 'input', role: 'textbox' }) })).toBe('R4 sensitive');
  });

  it('R5: posting text the agent wrote asks; a search does not', () => {
    expect(rule({ element: el({ label: 'Post', submits: true, form: { card: false, fills: { personal: false, text: true } } }) })).toBe('R5 sensitive');
    expect(rule({ verb: 'type', typing: { personal: false, submit: true }, element: el({ tag: 'textarea', editable: true, role: 'textbox' }) })).toBe('R5 sensitive');
    expect(rule({ verb: 'type', typing: { personal: false, submit: true }, element: el({ tag: 'input', type: 'text', editable: true, role: 'textbox' }) })).toBe('R5 sensitive');
    expect(rule({ verb: 'type', typing: { personal: false, submit: false }, element: el({ tag: 'input', type: 'text', editable: true, role: 'textbox' }) })).toBe('R8 act');
    expect(rule({ verb: 'type', typing: { personal: false, submit: true }, element: el({ tag: 'textarea', editable: true, search: true, role: 'combobox' }) })).toBe('R8 act');
  });

  it('R6: a file input is refused', () => {
    expect(rule({ element: el({ tag: 'input', type: 'file' }) })).toBe('R6 refused');
  });

  it('R7: facts that could not be read ask', () => {
    expect(rule({ element: null })).toBe('R7 sensitive');
  });

  it('R8: a search form, filters and plain clicks act without asking', () => {
    expect(rule({ verb: 'type', typing: { personal: false, submit: true }, element: el({ tag: 'input', type: 'search', role: 'searchbox', search: true }) })).toBe('R8 act');
    expect(rule({ verb: 'select', element: el({ tag: 'select', role: 'combobox', label: 'Sort by' }) })).toBe('R8 act');
    expect(rule({ element: el({ label: 'Next page' }) })).toBe('R8 act');
  });

  it('R9: reading, scrolling, tabs and snapshots are read', () => {
    for (const verb of ['snapshot', 'extract', 'screenshot', 'scroll', 'wait', 'tabs', 'close', 'ask-person'] as const) expect(rule({ verb, element: undefined })).toBe('R9 read');
  });
});

describe('who controls the browser', () => {
  it('a change needs the current epoch and moves it on', () => {
    const c = new Controller('agent');
    expect(() => c.change('take', 1)).toThrow(/changed hands/);
    c.change('take', 0);
    expect(c).toMatchObject({ controller: 'person', epoch: 1 });
    expect(c.agentMayAct()).toMatch(/person is using/);
    expect(() => c.change('pause', 1)).toThrow(/cannot pause/);
    c.change('return', 1);
    expect(c).toMatchObject({ controller: 'agent', epoch: 2 });
    c.change('pause', 2);
    expect(c.agentMayAct()).toMatch(/paused/);
    c.change('resume', 3);
    expect(c.agentMayAct()).toBeNull();
  });
});
