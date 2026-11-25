import { describe, expect, it } from 'vitest';
import { BrowserActions } from '../../server/src/features/browser/actions.ts';
import { Controller } from '../../server/src/features/browser/controller.ts';
import { BrowserSessions, type LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { BrowserStepRuns } from '../../server/src/features/browser/step-runs.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const config = loadConfig({});
const log = { append: async () => {}, update: async () => {} } as never;
const HAND_OFF = 'https://bank.example/auth?redirect_uri=https://other.example/cb';

function setup() {
  const sent: string[] = [];
  let b: LiveBrowser;
  // The person takes over while the question is open, then the answer comes back as allowed.
  const ask = () => { b.control.change('take', b.control.epoch); return { approvalId: 'a1', decision: Promise.resolve({ allow: true, reason: '' }) }; };
  const sessions = new BrowserSessions({ config, log, audit: () => {}, changed: () => {}, privateHosts: () => [], policy: async () => ({ refusal: null, refuse: () => null }), ask });
  const actions = new BrowserActions({ config, sessions, log, audit: () => {} });
  const page = { url: () => 'https://bank.example/home', title: async () => 'Bank', goto: async (u: string) => { sent.push(`goto ${u}`); return null; } };
  b = {
    id: 'b1', projectId: 'p1', owner: { kind: 'session', id: 's1' }, status: 'open', control: new Controller('agent'), agentEpoch: 0, authority: new Set(['bank.example']), allowed: new Set<string>(), pending: null, handoff: null, viaAuthority: false, cookieBase: new Map(), notes: [], watchers: new Set(),
    tabs: new Map([['t1', { id: 't1', page, fills: new Map(), armedUntil: 0 }]]), active: 't1',
    context: { cookies: async () => [], newPage: async () => { sent.push('newPage'); return page; } },
  } as unknown as LiveBrowser;
  return { actions, b, sent, page };
}

describe('a take-over stops an agent action that has not been sent yet (spec 44 review M6)', () => {
  it('navigate: approved after the person took over, the page is not opened', async () => {
    const { actions, b, sent } = setup();
    await expect(actions.run(b, 'navigate', { url: HAND_OFF })).rejects.toThrow(/took over/);
    expect(sent).toEqual([]);
  });

  it('a new tab: approved after the person took over, no tab opens', async () => {
    const { actions, b, sent } = setup();
    await expect(actions.run(b, 'tabs', { action: 'open', url: HAND_OFF })).rejects.toThrow(/took over/);
    expect(sent).toEqual([]);
  });

  it('type and send: a take-over while the text is filled in stops the Enter', async () => {
    const { actions, b, sent, page } = setup();
    b.authority.clear();
    const raw = { field: true, href: '', tag: 'input', type: 'search', autocomplete: '', role: '', label: 'Search', editable: true, search: true, link: false, submit: false, button: false, form: '0', card: false };
    let reads = 0;
    const field = {
      count: async () => 1,
      evaluate: async () => (reads++ % 2 === 0 ? raw : 'https://bank.example/home'),
      fill: async (t: string) => { sent.push(`fill ${t}`); b.control.change('take', b.control.epoch); },
      press: async (k: string) => { sent.push(`press ${k}`); },
    };
    Object.assign(page, { getByRef: () => field, waitForLoadState: async () => {} });
    await expect(actions.run(b, 'type', { ref: 'e1', text: 'shoes', submit: true })).rejects.toThrow(/took over/);
    expect(sent).toEqual(['fill shoes']);
  });
});

describe('a workflow page step the proxy refuses (live test W2)', () => {
  it('fails with the refusal instead of finishing with the refusal page as its content', async () => {
    const closed: string[] = [];
    const page = { url: () => 'http://127.0.0.1:4517/api/projects', title: async () => '', goto: async () => ({ status: () => 403 }) };
    const b = { id: 'b9', allowed: new Set(), refused: new Map([['127.0.0.1', { why: "127.0.0.1:4517 is ERZA's own port on a private address, which a call never reaches.", listable: false }]]), authority: new Set(), tabs: new Map([['t1', { id: 't1', page, fills: new Map(), armedUntil: 0 }]]), active: 't1' };
    const sessions = { start: async () => b, close: async (id: string) => { closed.push(id); } } as never;
    const actions = new BrowserActions({ config, sessions, log, audit: () => {} });
    const steps = new BrowserStepRuns({ config, sessions, actions, profiles: null });
    await expect(steps.run({ projectId: 'p1', runId: 'r1', url: 'http://127.0.0.1:4517/api/projects', extract: 'text', screenshot: false }, new AbortController().signal)).rejects.toThrow(/Refused: .*ERZA's own port/);
    expect(closed).toContain('b9');
  });
});
