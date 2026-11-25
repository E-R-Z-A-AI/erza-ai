import { describe, expect, it } from 'vitest';
import { decodeQueue, dropSent, editBack, EMPTY_QUEUE, encodeQueue, enqueue, hold, removeAt, turnEnded, type Queue } from '../../web/src/features/sessions/queue.ts';

const of = (...items: string[]): Queue => items.reduce((q, t) => enqueue(q, t, 10), EMPTY_QUEUE);

describe('the queue of messages written while a turn runs', () => {
  it('queues in order up to the limit and ignores blank text', () => {
    let q = EMPTY_QUEUE;
    for (const t of ['one', '  ', 'two', 'three']) q = enqueue(q, t, 2);
    expect(q).toEqual({ items: ['one', 'two'], held: null });
  });

  it('removes one line, and empties fully when the last goes', () => {
    expect(removeAt(of('a', 'b', 'c'), 1).items).toEqual(['a', 'c']);
    expect(removeAt(hold(of('a'), 'failed'), 0)).toEqual(EMPTY_QUEUE);
  });

  it('puts a line back in the composer, ahead of what is already typed', () => {
    expect(editBack(of('a', 'b'), 0, '')).toEqual({ queue: of('b'), draft: 'a' });
    expect(editBack(of('a', 'b'), 1, 'typed')).toEqual({ queue: of('a'), draft: 'b\n\ntyped' });
    expect(editBack(of('a'), 5, 'x')).toEqual({ queue: of('a'), draft: 'x' });
  });

  it('sends everything as one follow-up, blank line between, when a watched turn completes', () => {
    const ended = turnEnded(of('first', 'second\nline'), 'completed', true);
    expect(ended.send).toBe('first\n\nsecond\nline');
    expect(ended.queue.held).toBe('unsent');
    expect(dropSent(ended.queue, ended.send!)).toEqual(EMPTY_QUEUE);
  });

  it('keeps what was queued while the send was in flight, waiting on the new turn', () => {
    const q = enqueue(turnEnded(of('a', 'b'), 'completed', true).queue, 'c', 10);
    expect(dropSent(q, 'a\n\nb')).toEqual({ items: ['c'], held: null });
    expect(dropSent(q, 'something else')).toBe(q);
  });

  it('holds on failure, stop, interruption, an approval, or an end it did not see, and sends nothing', () => {
    for (const status of ['failed', 'cancelled', 'interrupted'] as const) {
      expect(turnEnded(of('a'), status, true)).toEqual({ queue: { items: ['a'], held: status }, send: null });
    }
    expect(turnEnded(of('a'), 'completed', false)).toEqual({ queue: { items: ['a'], held: 'away' }, send: null });
    const waited = hold(of('a'), 'approval');
    expect(turnEnded(waited, 'completed', true)).toEqual({ queue: waited, send: null });
    expect(hold(EMPTY_QUEUE, 'approval')).toEqual(EMPTY_QUEUE);
    expect(hold(hold(of('a'), 'failed'), 'approval').held).toBe('failed');
    expect(turnEnded(EMPTY_QUEUE, 'completed', true)).toEqual({ queue: EMPTY_QUEUE, send: null });
  });

  it('survives a reload: round-trips through storage, and junk reads as empty', () => {
    const q = hold(of('مرحبا', 'two'), 'failed');
    expect(decodeQueue(encodeQueue(q))).toEqual(q);
    expect(encodeQueue(EMPTY_QUEUE)).toBe('');
    for (const raw of ['', 'not json', '{"items":"x"}', '{"items":[1,""," "],"held":"nope"}']) expect(decodeQueue(raw)).toEqual(EMPTY_QUEUE);
    expect(decodeQueue('{"items":["a"],"held":"nope"}')).toEqual({ items: ['a'], held: null });
  });
});
