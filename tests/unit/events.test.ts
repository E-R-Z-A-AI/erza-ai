import { describe, expect, it, vi } from 'vitest';
import { EventBus, HeadWatcher, type AppEvent } from '../../server/src/features/events/index.ts';
import { eventProblem, hears } from '../../server/src/features/schedules/event-trigger.ts';

describe('the event bus', () => {
  it('delivers to every subscriber, survives a throwing one and stops after unsubscribe', () => {
    const bus = new EventBus();
    const seen: string[] = [];
    bus.on(() => { throw new Error('boom'); });
    const off = bus.on((e) => seen.push(e.name));
    bus.emit({ name: 'index-synced', projectId: 'p' });
    off();
    bus.emit({ name: 'index-synced', projectId: 'p' });
    expect(seen).toEqual(['index-synced']);
  });
});

describe('the head watcher', () => {
  it('records the first look silently and reports each later move once', async () => {
    const bus = new EventBus();
    const events: AppEvent[] = [];
    bus.on((e) => events.push(e));
    let head: string | null = 'aaa';
    const watcher = new HeadWatcher({ projects: () => [{ id: 'p', path: '/p' }], head: async () => head, intervalMs: 0 }, bus);
    await watcher.check();
    await watcher.check();
    head = 'bbb';
    await watcher.check();
    await watcher.check();
    head = null;
    await watcher.check();
    expect(events).toEqual([{ name: 'git-head-moved', projectId: 'p', from: 'aaa', to: 'bbb' }]);
  });

  it('does not poll when the interval is 0', () => {
    vi.useFakeTimers();
    const head = vi.fn(async () => 'x');
    new HeadWatcher({ projects: () => [{ id: 'p', path: '/p' }], head, intervalMs: 0 }, new EventBus()).start();
    vi.advanceTimersByTime(600_000);
    vi.useRealTimers();
    expect(head).not.toHaveBeenCalled();
  });
});

describe('which events a schedule hears', () => {
  const s = { id: 'a', projectId: 'p', event: { name: 'git-head-moved' as const } };
  it('matches by name and project; a global inbox event reaches every project', () => {
    expect(hears(s, { name: 'git-head-moved', projectId: 'p', from: null, to: 'x' })).toBe(true);
    expect(hears(s, { name: 'git-head-moved', projectId: 'q', from: null, to: 'x' })).toBe(false);
    expect(hears(s, { name: 'index-synced', projectId: 'p' })).toBe(false);
    expect(hears({ id: 'a', projectId: 'p', event: { name: 'inbox-changed' } }, { name: 'inbox-changed' })).toBe(true);
    expect(hears({ id: 'a', projectId: 'p' }, { name: 'inbox-changed' })).toBe(false);
  });

  it('ignores a scheduled run settling, so a session-settled schedule cannot trigger itself', () => {
    const t = { id: 'a', projectId: 'p', event: { name: 'session-settled' as const } };
    const settled = (unattended: boolean): AppEvent => ({ name: 'session-settled', projectId: 'p', sessionId: 's', status: 'completed', unattended });
    expect(hears(t, settled(true))).toBe(false);
    expect(hears(t, settled(false))).toBe(true);
  });

  it('ignores an inbox event its own run caused, but hears a different schedule', () => {
    const t = { id: 'a', projectId: 'p', event: { name: 'inbox-changed' as const } };
    expect(hears(t, { name: 'inbox-changed', projectId: 'p', scheduleId: 'a' })).toBe(false);
    expect(hears(t, { name: 'inbox-changed', projectId: 'p', scheduleId: 'b' })).toBe(true);
    expect(hears(t, { name: 'inbox-changed', projectId: 'p' })).toBe(true);
  });

  it('validates the trigger', () => {
    expect(eventProblem({ name: 'git-head-moved', debounceMs: 1000 }, 5000)).toBeNull();
    expect(eventProblem({ name: 'nope' }, 5000)).toEqual(expect.any(String));
    expect(eventProblem({ name: 'git-head-moved', debounceMs: 6000 }, 5000)).toEqual(expect.any(String));
    expect(eventProblem(null, 5000)).toEqual(expect.any(String));
  });
});
