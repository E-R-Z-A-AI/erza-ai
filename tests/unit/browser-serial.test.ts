import { describe, expect, it } from 'vitest';
import { BrowserActions } from '../../server/src/features/browser/actions.ts';
import { Controller } from '../../server/src/features/browser/controller.ts';
import { changeControl } from '../../server/src/features/browser/handoff.ts';
import { BrowserSessions, type AskResult, type LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const config = loadConfig({});
const log = { append: async () => {}, update: async () => {} } as never;

function setup(ask: () => AskResult = () => ({ approvalId: 'a1', decision: new Promise(() => {}) })) {
  const sessions = new BrowserSessions({ config, log, audit: () => {}, changed: () => {}, privateHosts: () => [], policy: async () => ({ refusal: null, refuse: () => null }), ask });
  const actions = new BrowserActions({ config, sessions, log, audit: () => {} });
  const timeline: string[] = [];
  const page = { url: () => 'https://shop.example/', title: async () => 'Shop', waitForTimeout: async (ms: number) => { timeline.push(`start ${ms}`); await new Promise((r) => setTimeout(r, ms)); timeline.push(`end ${ms}`); } };
  const b = {
    id: 'b1', projectId: 'p1', owner: { kind: 'session', id: 's1' }, status: 'open', control: new Controller('agent'), agentEpoch: 0, authority: new Set<string>(), allowed: new Set<string>(), refused: new Map<string, string>(), pending: null, handoff: null, viaAuthority: false, cookieBase: null, notes: [], watchers: new Set(),
    tabs: new Map([['t1', { id: 't1', page, fills: new Map(), armedUntil: 0 }]]), active: 't1',
    context: { cookies: async () => [], storageState: async () => ({ cookies: [], origins: [] }) },
  } as unknown as LiveBrowser;
  return { sessions, actions, b, timeline };
}

describe('one browser call at a time (spec 44 review M4, L4)', () => {
  it('M4: parallel tool calls on one browser run one after the other', async () => {
    const { actions, b, timeline } = setup();
    await Promise.all([actions.run(b, 'wait', { ms: 30 }), actions.run(b, 'wait', { ms: 5 })]);
    expect(timeline).toEqual(['start 30', 'end 30', 'start 5', 'end 5']);
  });

  it('M4: a failed call does not stop the next one', async () => {
    const { actions, b } = setup();
    await expect(actions.run(b, 'extract', { what: 'nothing' })).rejects.toThrow(/what must be/);
    await expect(actions.run(b, 'wait', { ms: 1 })).resolves.toBeDefined();
  });

  it('M4: a second question while one waits is refused and does not replace the first', async () => {
    const { sessions, b } = setup();
    void sessions.askPerson(b, 'Pay now', 'shop.example', 'click');
    expect(b.pending?.approvalId).toBe('a1');
    await expect(sessions.askPerson(b, 'Send it', 'shop.example', 'click')).rejects.toThrow(/waiting for the person/);
    expect(b.pending?.summary).toBe('Pay now');
  });

  it('M4: the agent cannot ask the person to take over while an approval waits', async () => {
    const { sessions, actions, b } = setup();
    void sessions.askPerson(b, 'Pay now', 'shop.example', 'click');
    await expect(actions.run(b, 'ask-person', { reason: 'sign in' })).rejects.toThrow(/waiting for the person/);
    expect(b.pending?.approvalId).toBe('a1');
  });

  it('L4: a request to take over has no approval id, and taking over clears it; an ask with nobody to answer leaves nothing pending', async () => {
    const { sessions, actions, b } = setup(() => ({ approvalId: null, decision: Promise.resolve({ allow: false, reason: 'nobody' }) }));
    await actions.run(b, 'ask-person', { reason: 'sign in' });
    expect(b.pending?.approvalId).toBeNull();
    await expect(sessions.askPerson(b, 'Pay now', 'shop.example', 'click')).rejects.toThrow(/asked to take over/);
    await changeControl({ sessions, log, audit: () => {}, trackers: [] }, b, { action: 'take', epoch: 0 });
    expect(b.pending).toBeNull();
    expect(await sessions.askPerson(b, 'Pay now', 'shop.example', 'click')).toBe(false);
    expect(b.pending).toBeNull();
  });
});

describe('what a watcher away from this computer sees (spec 44 review L3)', () => {
  it('tab addresses lose their query and fragment unless the viewer is the person at this computer', async () => {
    const { sessions, b } = setup();
    b.lastActive = Date.now();
    (b.tabs.get('t1')!.page as unknown as { url: () => string }).url = () => 'https://shop.example/cb?code=secret#token=x';
    expect((await sessions.view(b, false)).tabs[0]!.url).toBe('https://shop.example/cb');
    expect((await sessions.view(b, true)).tabs[0]!.url).toBe('https://shop.example/cb?code=secret#token=x');
  });
});

describe('what the agent is told after the person stepped in (live test T8)', () => {
  it('a pause and resume is not called a hand-back; a take-over and give-back is', async () => {
    const { sessions, actions, b } = setup();
    const deps = { sessions, log, audit: () => {}, trackers: [] };
    await changeControl(deps, b, { action: 'pause', epoch: 0 });
    await changeControl(deps, b, { action: 'resume', epoch: 1 });
    const resumed = (await actions.run(b, 'wait', {})).text;
    expect(resumed).toMatch(/paused the browser and resumed it/);
    expect(resumed).not.toMatch(/handed it back/);
    expect((await actions.run(b, 'wait', {})).text).not.toMatch(/paused|handed/);
    await changeControl(deps, b, { action: 'take', epoch: 2 });
    await changeControl(deps, b, { action: 'return', epoch: 3 });
    expect((await actions.run(b, 'wait', {})).text).toMatch(/handed it back/);
  });
});
