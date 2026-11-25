import { afterEach, describe, expect, it, vi } from 'vitest';

const serve = (...stamps: (string | null)[]) => {
  const queue = [...stamps];
  vi.stubGlobal('fetch', vi.fn(async () => {
    const s = queue.length > 1 ? queue.shift() : queue[0];
    return s === null ? new Response('no', { status: 404 }) : Response.json({ builtAt: s });
  }));
};
const fresh = async () => { vi.resetModules(); return (await import('../../web/src/app/pageVersion.ts')).pageIsStale; };

describe('pageIsStale', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is false while the bridge serves the page this one was loaded from', async () => {
    serve('2026-11-18T10:00:00Z');
    expect(await (await fresh())()).toBe(false);
  });
  it('is true once the bridge serves a newer page', async () => {
    serve('2026-11-18T10:00:00Z', '2026-11-18T13:00:00Z');
    expect(await (await fresh())()).toBe(true);
  });
  it('never claims an update it cannot see', async () => {
    serve(null);
    expect(await (await fresh())()).toBe(false);
  });
});
