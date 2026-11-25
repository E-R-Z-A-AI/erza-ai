import { describe, expect, it } from 'vitest';
import { SerialQueue } from '../../server/src/shared/serial-queue.ts';

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('SerialQueue', () => {
  it('runs jobs one at a time in the order added, and idle() resolves after the last', async () => {
    const queue = new SerialQueue({ dedupe: 'tail', onError: () => {} });
    const order: string[] = [];
    let running = 0;
    let most = 0;
    for (const key of ['a', 'b', 'c']) queue.add(key, async () => { running++; most = Math.max(most, running); await later(5); running--; order.push(key); });
    await queue.idle();
    expect(order).toEqual(['a', 'b', 'c']);
    expect(most).toBe(1);
  });

  it('reports a failure and goes on with the next job', async () => {
    const failures: string[] = [];
    const queue = new SerialQueue({ dedupe: 'tail', onError: (key, e) => failures.push(`${key}: ${e.message}`) });
    const done: string[] = [];
    queue.add('bad', async () => { throw new Error('boom'); });
    queue.add('good', async () => { done.push('good'); });
    await queue.idle();
    expect(failures).toEqual(['bad: boom']);
    expect(done).toEqual(['good']);
  });

  it('leaves a job that outlives its timeout behind and starts the next one', async () => {
    const failures: string[] = [];
    const queue = new SerialQueue({ dedupe: 'tail', timeoutMs: 20, onError: (key, e) => failures.push(`${key}: ${e.message}`) });
    const done: string[] = [];
    queue.add('stuck', () => new Promise(() => {}));
    queue.add('next', async () => { done.push('next'); });
    await queue.idle();
    expect(failures).toEqual(['stuck: took longer than 20 ms']);
    expect(done).toEqual(['next']);
  });

  it("'tail' skips only a repeat of the last waiting job, so work between two of them keeps its order", async () => {
    const queue = new SerialQueue({ dedupe: 'tail', onError: () => {} });
    const order: string[] = [];
    queue.add('first', () => later(5));
    for (const key of ['extract', 'extract', 'remove', 'extract']) queue.add(key, async () => { order.push(key); });
    await queue.idle();
    expect(order).toEqual(['extract', 'remove', 'extract']);
  });

  it("'all' skips a job already waiting or running, and remove() drops a waiting one", async () => {
    const queue = new SerialQueue({ dedupe: 'all', onError: () => {} });
    const order: string[] = [];
    expect(queue.add('a', async () => { await later(10); order.push('a'); })).toBe(true);
    expect(queue.add('a', async () => { order.push('again'); })).toBe(false);
    expect(queue.add('b', async () => { order.push('b'); })).toBe(true);
    expect(queue.add('c', async () => { order.push('c'); })).toBe(true);
    expect(queue.add('b', async () => { order.push('b2'); })).toBe(false);
    expect(queue.state()).toEqual({ running: 'a', waiting: ['b', 'c'] });
    queue.remove('b');
    await queue.idle();
    expect(order).toEqual(['a', 'c']);
    expect(queue.state()).toEqual({ running: null, waiting: [] });
  });
});
