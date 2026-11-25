import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { dueSlots, nextDue } from '../../server/src/features/schedules/cadence.ts';
import { classifyFailure, didWork, retryAt } from '../../server/src/features/schedules/retry.ts';
import { ScheduleStore } from '../../server/src/features/schedules/store.ts';
import { machineZone, zoneProblem } from '../../server/src/features/schedules/zone.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { tempDir } from '../support/fixture.ts';

const utc = (iso: string) => new Date(iso);

describe('schedule time zones', () => {
  it('knows a zone by its IANA name and refuses anything else', () => {
    expect(zoneProblem('Europe/Berlin')).toBeNull();
    expect(zoneProblem('UTC')).toBeNull();
    for (const bad of ['Mars/Base', '', '  ', 3, null]) expect(zoneProblem(bad)).toEqual(expect.any(String));
  });

  it('reads a daily time and its weekdays in the schedule’s zone, whatever the machine’s', () => {
    expect(nextDue({ kind: 'daily', at: '09:00' }, utc('2026-11-09T12:00:00Z'), 'America/New_York')).toEqual(utc('2026-11-09T14:00:00Z'));
    expect(nextDue({ kind: 'daily', at: '09:00' }, utc('2026-11-09T12:00:00Z'), 'Asia/Tokyo')).toEqual(utc('2026-11-10T00:00:00Z'));
    // Monday 07:00 in Tokyo is still Sunday in UTC.
    expect(nextDue({ kind: 'daily', at: '07:00', days: [1] }, utc('2026-11-15T12:00:00Z'), 'Asia/Tokyo')).toEqual(utc('2026-11-15T22:00:00Z'));
  });

  it.each([
    // Berlin skips 02:00–03:00 on 29 March and repeats it on 25 October 2026.
    ['Europe/Berlin', '2026-03-28T12:00:00Z', '2026-03-29T01:30:00Z', '2026-03-30T00:30:00Z', '2026-10-24T12:00:00Z', '2026-10-25T00:30:00Z', '2026-10-26T01:30:00Z'],
    // New York skips 02:00–03:00 on 8 March and repeats 01:00–02:00 on 1 November 2026.
    ['America/New_York', '2026-03-07T12:00:00Z', '2026-03-08T07:30:00Z', '2026-03-09T06:30:00Z', '2026-10-31T12:00:00Z', '2026-11-01T05:30:00Z', '2026-11-02T06:30:00Z'],
  ])('runs once in %s on the night the slot does not exist and on the night it happens twice', (zone, beforeGap, inGap, afterGap, beforeRepeat, repeated, afterRepeat) => {
    const gap = { kind: 'daily', at: '02:30' } as const;
    expect(nextDue(gap, utc(beforeGap), zone)).toEqual(utc(inGap));
    expect(nextDue(gap, utc(inGap), zone)).toEqual(utc(afterGap));
    expect(dueSlots(gap, utc(beforeGap), utc(afterGap), zone)).toEqual({ count: 2, latest: utc(afterGap) });

    const twice = { kind: 'daily', at: zone === 'America/New_York' ? '01:30' : '02:30' } as const;
    expect(nextDue(twice, utc(beforeRepeat), zone)).toEqual(utc(repeated));
    expect(nextDue(twice, utc(repeated), zone)).toEqual(utc(afterRepeat));
    expect(dueSlots(twice, utc(beforeRepeat), utc(afterRepeat), zone)).toEqual({ count: 2, latest: utc(afterRepeat) });
  });

  it('stamps schedules saved before time zones with the machine’s zone on first load', () => {
    const dir = tempDir('zones');
    const store = new Store(dir);
    store.writeJson('schedules.json', { schedules: [{ id: 's1', projectId: 'p', title: 't', prompt: 'x', providerId: 'claude', mode: 'plan', cadence: { kind: 'daily', at: '09:00' }, enabled: false, createdAt: 'x', consecutiveFailures: 0, connections: [], trust: null, lastDueAt: null, active: null, runs: [] }] });
    const book = new ScheduleStore(loadConfig({ ACC_DATA_DIR: dir }), store);
    expect(book.require('s1').timeZone).toBe(machineZone());
    expect(store.readJson<{ schedules: { timeZone: string }[] }>('schedules.json', { schedules: [] }).schedules[0].timeZone).toBe(machineZone());
  });
});

describe('trying a scheduled run again', () => {
  it.each([
    ['getaddrinfo ENOTFOUND api.anthropic.com', 'a name lookup (DNS) error'],
    ['Claude stopped with an error: read ECONNRESET', 'a connection error'],
    ['stream disconnected before completion: error sending request', 'a connection error'],
    ['TypeError: fetch failed', 'a connection error'],
    ['API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', 'the provider being unavailable'],
    ['unexpected status 503 Service Unavailable', 'the provider being unavailable'],
    ['exceeded retry limit, last status: 429 Too Many Requests', 'a rate limit'],
  ])('tries again after %s', (text, reason) => {
    expect(classifyFailure(text)).toEqual({ kind: 'transient', reason });
  });

  it('never tries a usage limit again, and keeps the time it names', () => {
    expect(classifyFailure('Claude AI usage limit reached|1767225600')).toEqual({ kind: 'limit', until: 'try again after 2026-01-01T00:00:00.000Z' });
    expect(classifyFailure("You've hit your usage limit. Try again at 3:45 PM.")).toEqual({ kind: 'limit', until: 'Try again at 3:45 PM' });
    expect(classifyFailure('5-hour limit reached ∙ resets 3pm')).toEqual({ kind: 'limit', until: 'resets 3pm' });
    expect(classifyFailure('429 rate limited: your monthly quota is used up')).toMatchObject({ kind: 'limit' });
  });

  it('leaves anything else a plain failure', () => {
    for (const text of ['Claude is not signed in. Run claude login.', 'The session failed.', 'Claude could not be started: its executable was not found.']) expect(classifyFailure(text)).toBeNull();
  });

  it('waits each configured span in turn, at most that many times, never past the next slot', () => {
    const now = utc('2026-11-09T09:00:00Z');
    const slot = utc('2026-11-09T13:00:00Z');
    expect(retryAt(0, [5, 15, 30], now, slot)).toEqual(utc('2026-11-09T09:05:00Z'));
    expect(retryAt(2, [5, 15, 30], now, slot)).toEqual(utc('2026-11-09T09:30:00Z'));
    expect(retryAt(3, [5, 15, 30], now, slot)).toBeNull();
    expect(retryAt(0, [], now, slot)).toBeNull();
    expect(retryAt(0, [240], now, slot)).toBeNull();
  });

  it('counts a run that read, said or asked anything as having done work', () => {
    const record = (kinds: string[]) => ({ events: kinds.map((kind) => ({ kind })) }) as unknown as SessionRecord;
    expect(didWork(record(['status', 'prompt', 'init', 'log', 'error']))).toBe(false);
    for (const kind of ['tool', 'text', 'approval']) expect(didWork(record(['init', kind]))).toBe(true);
  });
});
