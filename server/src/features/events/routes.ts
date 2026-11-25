import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { EventBus } from './bus.ts';
import { liveEvent } from './live.ts';

export function eventRoutes({ events, pingMs }: { events: EventBus; pingMs: number }): Hono {
  const app = new Hono();

  app.get('/api/events', (c) => streamSSE(c, async (s) => {
    let closed = false;
    let wake: (() => void) | null = null;
    const queue: string[] = [];
    const off = events.on((e) => { const live = liveEvent(e); if (live) { queue.push(JSON.stringify(live)); wake?.(); } });
    s.onAbort(() => { closed = true; wake?.(); });
    try {
      await s.write(': open\n\n');
      while (!closed) {
        while (queue.length) await s.writeSSE({ data: queue.shift()! });
        const idle = new Promise<void>((resolve) => { wake = resolve; });
        await Promise.race([idle, new Promise<void>((r) => setTimeout(r, pingMs))]);
        wake = null;
        if (!closed && !queue.length) await s.write(': ping\n\n');
      }
    } finally { off(); }
  }));

  return app;
}
