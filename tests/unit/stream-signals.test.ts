import { describe, expect, it } from 'vitest';
import { streamLook, type SignalContext, type StreamInput } from '../../server/src/features/streams/signals.ts';
import { streamsAfterSession } from '../../server/src/features/streams/session-end.ts';
import { touchedStreams } from '../../server/src/features/streams/touched.ts';

const stream = (over: Partial<StreamInput> = {}): StreamInput => ({ id: 'checkout-tax', status: 'open', agent: 'sess-1', next: 'finish T-001 and T-003', body: 'Nothing else.', updated: '2026-11-10', ...over });
const ctx = (over: Partial<SignalContext> = {}): SignalContext => ({ tasks: [], commits: [], agentEnded: null, ownerEvents: [], ...over });
const commit = (subject: string) => ({ sha: 'abc', at: '2026-11-12T10:00:00Z', subject });

describe('streamLook', () => {
  it('says finished when every task the stream names is accepted, and counts the commits since', () => {
    const look = streamLook(stream(), ctx({ tasks: [{ key: 'S-001/T-001', done: true }, { key: 'S-001/T-003', done: true }, { key: 'S-001/T-009', done: false }], commits: [commit('Round prices'), commit('b'), commit('c'), commit('d')] }));
    expect(look.finished).toBe(true);
    expect(look.line).toBe('Looks finished: T-001 and T-003 are accepted, 4 commits since.');
    expect(look.latest?.subject).toBe('Round prices');
    expect(look.evidence.join(' ')).toContain('S-001/T-001');
  });

  it('is not finished while one named task is open', () => {
    const look = streamLook(stream(), ctx({ tasks: [{ key: 'S-001/T-001', done: true }, { key: 'S-001/T-003', done: false }] }));
    expect(look.finished).toBe(false);
    expect(look.line).toBe('');
    expect(look.evidence[0]).toContain('S-001/T-003 is not accepted yet');
  });

  it('keeps commits and an ended session as evidence, finished only when both hold', () => {
    expect(streamLook(stream({ next: 'polish' }), ctx({ commits: [commit('x')] })).finished).toBe(false);
    expect(streamLook(stream({ next: 'polish' }), ctx({ agentEnded: true })).finished).toBe(false);
    expect(streamLook(stream({ next: 'polish' }), ctx({ agentEnded: true, commits: [commit('x')] })).finished).toBe(true);
  });

  it('finds no signal when no commit touched its paths and nothing else changed', () => {
    const look = streamLook(stream({ next: 'polish' }), ctx({ tasks: [{ key: 'S-001/T-001', done: true }], commits: [], agentEnded: false }));
    expect(look).toMatchObject({ finished: false, commits: 0, latest: null, evidence: [] });
  });

  it('matches a waiting-owner stream to an approval after it was written, and ignores older or unrelated ones', () => {
    const waiting = stream({ status: 'waiting-owner', next: 'which table for checkout-tax gift cards' });
    const events = [
      { kind: 'approval' as const, at: '2026-11-12T09:00:00Z', text: 'allowed command checkout-tax migration', label: 'You decided an approval' },
      { kind: 'approval' as const, at: '2026-11-05T09:00:00Z', text: 'checkout-tax earlier', label: 'Old' },
      { kind: 'approval' as const, at: '2026-11-12T09:00:00Z', text: 'something else entirely', label: 'Other' },
    ];
    const look = streamLook(waiting, ctx({ ownerEvents: events }));
    expect(look.finished).toBe(true);
    expect(look.line).toContain('you have answered since');
    expect(look.evidence).toHaveLength(1);
    expect(streamLook(stream({ status: 'open' }), ctx({ ownerEvents: events })).finished).toBe(false);
  });
});

describe('touchedStreams', () => {
  const streams = [{ id: 'a', paths: ['src/app/**'] }, { id: 'b', paths: ['src/api/refund/'] }, { id: 'c', paths: [] }];
  it('names the streams whose paths a session wrote in, not the stream file itself', () => {
    expect(touchedStreams(streams, ['src/app/main.py', 'README.md'])).toEqual(['a']);
    expect(touchedStreams(streams, ['src/api/refund/round.py'])).toEqual(['b']);
    expect(touchedStreams(streams, ['docs/x.md', '.agents/handoff/a.md'])).toEqual([]);
  });
});

describe('streamsAfterSession', () => {
  it('leaves one inbox note per session and stream, only for streams the session wrote in', () => {
    const notes: { title: string }[] = [];
    const after = streamsAfterSession({
      config: {} as never,
      streams: () => [{ id: 'a', paths: ['src/app/**'] }, { id: 'b', paths: ['docs/**'] }],
      written: () => ['src/app/main.py'],
      note: (n) => notes.push(n),
    });
    const session = { id: 's1', projectId: 'p', root: '/r', title: 'Fix cart' };
    after(session);
    after(session);
    expect(notes.map((n) => n.title)).toEqual(['Stream a may need updating or closing']);
  });
});
