import { RateLimiter } from '../../../shared/rate-limit.ts';
import type { Limits } from '../definition.ts';
import { pause, type LimiterConfig } from './retry.ts';

export type LimitReason = 'queue' | 'wait' | 'error' | 'aborted';
export class LimitRefused extends Error {
  readonly reason: LimitReason;
  constructor(reason: LimitReason, message: string) { super(message); this.reason = reason; }
}

export interface Limiter {
  // Resolves with a release once a call may start; refuses when the queue is full, the wait is too long or the signal aborts.
  acquire(connectionId: string, limits: Limits, bucket: string, signal?: AbortSignal): Promise<() => void>;
}

const DAY_MS = 86_400_000;
interface Day { from: number; used: number }
interface Conn { active: number; waiting: number; minute: Map<string, RateLimiter>; day: Map<string, Day>; wake: Set<() => void> }

export function createLimiter(cfg: Pick<LimiterConfig, 'queueMax' | 'waitMaxMs'>, now: () => number = Date.now): Limiter {
  const conns = new Map<string, Conn>();
  const connOf = (id: string): Conn => {
    let c = conns.get(id);
    if (!c) { c = { active: 0, waiting: 0, minute: new Map(), day: new Map(), wake: new Set() }; conns.set(id, c); }
    return c;
  };

  // 0 when a token was spent; otherwise how long until one may be.
  const take = (c: Conn, limits: Limits, bucket: string): number => {
    const b = limits.buckets[bucket] ?? limits.buckets.default;
    if (!b) throw new Error(`no bucket ${bucket}`);
    const t = now();
    let day: Day | undefined;
    if (b.perDay) {
      day = c.day.get(bucket);
      if (!day || t - day.from >= DAY_MS) { day = { from: t, used: 0 }; c.day.set(bucket, day); }
      if (day.used >= b.perDay) return day.from + DAY_MS - t;
    }
    if (b.perMinute) {
      let m = c.minute.get(bucket);
      if (!m) { m = new RateLimiter({ perMinute: b.perMinute, burst: b.perMinute, maxKeys: 1 }, now); c.minute.set(bucket, m); }
      const wait = m.take(bucket);
      if (wait > 0) return wait * 1000;
    }
    if (day) day.used += 1;
    return 0;
  };

  const released = (c: Conn, ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop); c.wake.delete(done); resolve(); };
    const stop = () => { done(); reject(signal!.reason); };
    const timer = setTimeout(done, ms);
    c.wake.add(done);
    signal?.addEventListener('abort', stop, { once: true });
  });

  return {
    async acquire(connectionId, limits, bucket, signal) {
      const c = connOf(connectionId);
      if (c.waiting >= cfg.queueMax) throw new LimitRefused('queue', `Too many calls are waiting for this connection (${cfg.queueMax}); try again later.`);
      c.waiting += 1;
      const deadline = now() + cfg.waitMaxMs;
      try {
        for (;;) {
          if (signal?.aborted) throw new LimitRefused('aborted', 'The call was stopped while it waited for its rate limit.');
          const left = deadline - now();
          if (c.active < limits.concurrent) {
            const wait = take(c, limits, bucket);
            if (wait === 0) {
              c.active += 1;
              let once = false;
              return () => { if (once) return; once = true; c.active -= 1; for (const w of [...c.wake]) w(); };
            }
            if (wait > left) throw new LimitRefused('wait', `The service's rate limit would make this call wait ${Math.ceil(wait / 1000)} s, longer than the ${Math.ceil(cfg.waitMaxMs / 1000)} s allowed.`);
            await pause(wait, signal);
          } else {
            if (left <= 0) throw new LimitRefused('wait', 'The call waited too long for a free slot on this connection.');
            await released(c, left, signal);
          }
        }
      } catch (e) {
        if (e instanceof LimitRefused) throw e;
        if (signal?.aborted) throw new LimitRefused('aborted', 'The call was stopped while it waited for its rate limit.');
        throw new LimitRefused('error', 'The rate limit could not be checked, so the call was refused.');
      } finally { c.waiting -= 1; }
    },
  };
}
