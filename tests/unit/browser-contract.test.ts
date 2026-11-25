import { describe, expect, it } from 'vitest';
import { BROWSER_CLOSE_REASONS, BROWSER_CONTROL_ACTIONS, BROWSER_TAB_ACTIONS, type BrowserSessionView, type BrowserStreamEvent, type BrowserInputRequest, type BrowserSessionsResponse } from '../../contracts/browser.ts';
import { LIVE_EVENT_NAMES } from '../../contracts/live.ts';

describe('browser contract', () => {
  it('compiles the shapes both lanes share', () => {
    const view = {
      id: 'b1', projectId: 'p1', owner: { kind: 'session', id: 's1' }, status: 'open', controller: 'agent', epoch: 0,
      tabs: [{ tabId: 't1', url: 'https://example.com/', title: 'Example', active: true }], viewport: { width: 1280, height: 800 },
      profile: null, authorityDomains: [], pending: null, refusals: [], mayControl: true, createdAt: '', lastActiveAt: '', expiresAt: '',
    } satisfies BrowserSessionView;
    const events: BrowserStreamEvent[] = [{ type: 'state', session: view }, { type: 'frame', tabId: 't1', seq: 1, at: 0, width: 1280, height: 800, jpeg: '' }, { type: 'closed', reason: 'person' }];
    const input = { epoch: 0, tabId: 't1', events: [{ t: 'text', text: 'مرحبا' }, { t: 'key', phase: 'down', key: 'Enter', code: 'Enter', mods: 0 }] } satisfies BrowserInputRequest;
    const list = { sessions: [view], max: 3, enabled: false, problem: null } satisfies BrowserSessionsResponse;
    expect(events).toHaveLength(3);
    expect(input.events).toHaveLength(2);
    expect(list.sessions[0]!.id).toBe('b1');
    expect(BROWSER_CONTROL_ACTIONS).toEqual(['take', 'return', 'pause', 'resume']);
    expect(BROWSER_TAB_ACTIONS).toContain('navigate');
    expect(BROWSER_CLOSE_REASONS).toContain('recovered');
    expect(LIVE_EVENT_NAMES).toContain('browser-session-changed');
  });
});
