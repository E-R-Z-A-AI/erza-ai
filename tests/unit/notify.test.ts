// The browser module under test touches Notification and window, which the server project has no types for.
/// <reference lib="dom" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyUsage, addUsage, type HomeResponse, type ResultEvent, type SchedulesResponse, type ScheduleView, type SessionSummary } from '../../contracts/api.ts';
import { alerts, away, notifyEnabled, snapshot } from '../../web/src/features/home/notify.ts';

const session = (id: string, status: string, pendingApprovals = 0) => ({ id, projectId: 'p1', title: `title ${id}`, status, pendingApprovals }) as unknown as SessionSummary;
const home = (...list: SessionSummary[]) => ({ sessions: { active: list.filter((s) => ['running', 'starting', 'awaiting-approval'].includes(s.status)), recent: list.filter((s) => !['running', 'starting', 'awaiting-approval'].includes(s.status)) } }) as unknown as HomeResponse;
const run = (scheduleId: string, startedAt: string, outcome: string, sessionId: string | null = null) => ({ scheduleId, sessionId, startedAt, endedAt: startedAt, outcome, summary: 'a draft' });
const schedule = (id: string, extra: Partial<ScheduleView> = {}) => ({ id, title: `sched ${id}`, runs: [], consecutiveFailures: 0, ...extra }) as unknown as ScheduleView;
const sched = (...s: ScheduleView[]) => ({ schedules: s }) as unknown as SchedulesResponse;

describe('notification alerts', () => {
  it('raises nothing for what was already there at the first look', () => {
    const h = home(session('a', 'running', 1), session('b', 'completed'));
    const s = sched(schedule('x', { runs: [run('x', 't1', 'passed')] as never, disabledReason: 'off' }));
    expect(alerts(snapshot(h, s), h, s)).toEqual([]);
  });

  it('leaves waiting approvals to the approval nudges', () => {
    const before = snapshot(home(session('a', 'running')), sched());
    expect(alerts(before, home(session('a', 'awaiting-approval', 1)), sched())).toEqual([]);
  });

  it('alerts when a session that was active has finished, failed or been cancelled', () => {
    const before = snapshot(home(session('a', 'running'), session('b', 'running'), session('c', 'running')), sched());
    const now = alerts(before, home(session('a', 'completed'), session('b', 'failed'), session('c', 'cancelled')), sched());
    expect(now.map((a) => a.title)).toEqual(['Chat finished', 'Chat failed', 'Chat cancelled']);
  });

  it('does not alert for a session that was already over, or that appears already over', () => {
    const before = snapshot(home(session('a', 'completed')), sched());
    expect(alerts(before, home(session('a', 'completed'), session('new', 'completed')), sched())).toEqual([]);
  });

  it('alerts for a scheduled run once, by its outcome, and not for a cancelled or missed one', () => {
    const before = snapshot(home(), sched(schedule('x')));
    const after = sched(schedule('x', { runs: [run('x', 't2', 'failed'), run('x', 't1', 'passed'), run('x', 't0', 'cancelled'), run('x', 'tm', 'missed')] as never }));
    const out = alerts(before, home(), after);
    expect(out.map((a) => a.title)).toEqual(['Scheduled run failed', 'Scheduled run finished: a draft is ready']);
    expect(out.every((a) => a.open.view === 'schedules')).toBe(true);
    expect(alerts(snapshot(home(), after), home(), after)).toEqual([]);
  });

  it('alerts when ERZA switches a schedule off, not when it was already off or only paused', () => {
    const before = snapshot(home(), sched(schedule('x'), schedule('y', { disabledReason: 'too many failures' }), schedule('z')));
    const after = sched(schedule('x', { disabledReason: '3 failures', consecutiveFailures: 3 }), schedule('y', { disabledReason: 'too many failures' }), schedule('z', { enabled: false }));
    const out = alerts(before, home(), after);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: 'Schedule switched off', tag: 'off:x:3' });
  });

  it('does not alert twice for the session of a scheduled run', () => {
    const before = snapshot(home(session('s1', 'running')), sched(schedule('x')));
    const after = sched(schedule('x', { runs: [run('x', 't1', 'passed', 's1')] as never }));
    const out = alerts(before, home(session('s1', 'completed')), after);
    expect(out.map((a) => a.title)).toEqual(['Scheduled run finished: a draft is ready']);
  });
});

describe('usage totals', () => {
  const result = (r: Partial<ResultEvent>) => ({ kind: 'result', ok: true, subtype: 'success', seq: 1, at: 'a', turn: 1, ...r }) as ResultEvent;

  it('starts with nothing reported', () => {
    expect(emptyUsage()).toEqual({ costUsd: null, inputTokens: null, cachedTokens: null, outputTokens: null, costNotReportedBy: [], tokensNotReportedBy: [] });
  });

  it('adds cost and tokens across results', () => {
    const u = emptyUsage();
    addUsage(u, 'claude', result({ costUsd: 0.25, usage: { input_tokens: 100, output_tokens: 10 } }));
    addUsage(u, 'claude', result({ costUsd: 0.5, usage: { input_tokens: 50, cached_input_tokens: 40 } }));
    expect(u).toMatchObject({ costUsd: 0.75, inputTokens: 150, cachedTokens: 40, outputTokens: 10, costNotReportedBy: [], tokensNotReportedBy: [] });
  });

  it('names a runtime that reported no cost or no tokens once, without counting it as zero', () => {
    const u = emptyUsage();
    addUsage(u, 'codex', result({}));
    addUsage(u, 'codex', result({}));
    expect(u).toEqual({ costUsd: null, inputTokens: null, cachedTokens: null, outputTokens: null, costNotReportedBy: ['codex'], tokensNotReportedBy: ['codex'] });
    addUsage(u, 'claude', result({ costUsd: 1, usage: { input_tokens: 5, output_tokens: 6 } }));
    expect(u).toMatchObject({ costUsd: 1, inputTokens: 5, outputTokens: 6, costNotReportedBy: ['codex'], tokensNotReportedBy: ['codex'] });
  });

  it('keeps a reported zero cost as a figure', () => {
    const u = emptyUsage();
    addUsage(u, 'claude', result({ costUsd: 0 }));
    expect(u.costUsd).toBe(0);
    expect(u.costNotReportedBy).toEqual([]);
  });
});

describe('notifying in the installed app', () => {
  const stub = (saved: string | null, desktop: boolean, permission = 'granted') => {
    vi.stubGlobal('localStorage', { getItem: () => saved });
    vi.stubGlobal('Notification', { permission });
    vi.stubGlobal('window', desktop ? { erzaDesktop: {} } : {});
  };
  afterEach(() => vi.unstubAllGlobals());

  it('notifies by default in the app, but never against a saved off or without permission', () => {
    stub(null, true);
    expect(notifyEnabled()).toBe(true);
    stub('off', true);
    expect(notifyEnabled()).toBe(false);
    stub(null, true, 'denied');
    expect(notifyEnabled()).toBe(false);
  });

  it('keeps a browser opt-in', () => {
    stub(null, false);
    expect(notifyEnabled()).toBe(false);
    stub('on', false);
    expect(notifyEnabled()).toBe(true);
  });

  it('counts a window that is visible but not focused as away', () => {
    vi.stubGlobal('document', { hidden: false, hasFocus: () => false });
    expect(away()).toBe(true);
    vi.stubGlobal('document', { hidden: false, hasFocus: () => true });
    expect(away()).toBe(false);
  });
});
