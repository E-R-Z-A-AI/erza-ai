import { describe, expect, it } from 'vitest';
import { LANE, ModelLane } from '../../server/src/features/knowledge/search/lane.ts';

const gate = () => { let open!: () => void; const wait = new Promise<void>((resolve) => { open = resolve; }); return { wait, open }; };

describe('model lane', () => {
  it('runs one piece of work at a time, a question before the backlog and media last', async () => {
    const lane = new ModelLane();
    const first = gate();
    const order: string[] = [];
    let together = 0;
    let most = 0;
    const work = (name: string, hold?: Promise<void>) => async () => { most = Math.max(most, ++together); await hold; order.push(name); together--; return name; };

    const running = lane.run(LANE.embed, work('batch 1', first.wait));
    const all = [
      running,
      lane.run(LANE.media, work('image')),
      lane.run(LANE.embed, work('batch 2')),
      lane.run(LANE.question, work('question')),
      lane.run(LANE.embed, work('batch 3')),
    ];
    first.open();
    expect(await Promise.all(all)).toEqual(['batch 1', 'image', 'batch 2', 'question', 'batch 3']);
    expect(order).toEqual(['batch 1', 'question', 'batch 2', 'batch 3', 'image']);
    expect(most).toBe(1);
  });

  it('drops work whose time ran out while it waited, and keeps going after a failure', async () => {
    const lane = new ModelLane();
    const first = gate();
    const ran: string[] = [];
    const running = lane.run(LANE.embed, async () => { await first.wait; throw new Error('service down'); });
    const limit = new AbortController();
    const late = lane.run(LANE.question, async () => { ran.push('late question'); }, limit.signal);
    const next = lane.run(LANE.embed, async () => { ran.push('next batch'); });
    limit.abort(new Error('too late'));
    await expect(late).rejects.toThrow('too late');
    first.open();
    await expect(running).rejects.toThrow('service down');
    await next;
    expect(ran).toEqual(['next batch']);
  });
});
