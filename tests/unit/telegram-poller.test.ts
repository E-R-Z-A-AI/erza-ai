import { describe, expect, it } from 'vitest';
import { TelegramApi, type TelegramUpdate } from '../../server/src/shared/telegram-api.ts';
import { TelegramPoller } from '../../server/src/shared/telegram-poller.ts';
import { fakeTelegram } from '../helpers/fake-telegram.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await wait(5); expect(ok()).toBe(true); };

function rig(saved: { offset: number }, backoffMaxMs = 80) {
  const tg = fakeTelegram();
  const api = new TelegramApi(async () => '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ', tg.fetchFn, { baseUrl: 'http://telegram.fake', timeoutMs: 1000 });
  const handled: number[] = [];
  const warns: string[] = [];
  const make = () => new TelegramPoller({
    api, active: () => true, warn: (l) => warns.push(l),
    handle: async (u: TelegramUpdate) => { handled.push(u.update_id); },
    offset: { load: () => saved.offset, save: (n) => { saved.offset = n; } },
    settings: { pauseMs: 10, seconds: 0, backoffMaxMs },
  });
  return { tg, make, handled, warns };
}

describe('the Telegram poller', () => {
  it('saves the offset after a batch, and after a restart the first poll carries it and repeats nothing', async () => {
    const saved = { offset: 0 };
    const r = rig(saved);
    const first = r.tg.push({ message: { message_id: 1, date: 0, text: 'hi', chat: { id: 1, type: 'private' } } });
    const a = r.make();
    a.start();
    await until(() => r.handled.length === 1);
    a.stop();
    expect(saved.offset).toBe(first + 1);

    const restarted = rig(saved);
    restarted.tg.push({ message: { message_id: 1, date: 0, text: 'hi', chat: { id: 1, type: 'private' } } });
    const b = restarted.make();
    b.start();
    await until(() => restarted.tg.of('getUpdates').length > 0);
    b.stop();
    expect(restarted.tg.of('getUpdates')[0]!.body.offset).toBe(first + 1);
    expect(restarted.handled).toEqual([]);
  });

  it('names a 409 as a conflict, waits the longest backoff, and clears it on the next success', async () => {
    const r = rig({ offset: 0 }, 150);
    let conflict = true;
    r.tg.script('getUpdates', () => (conflict ? { status: 409, body: { ok: false, error_code: 409, description: 'Conflict: terminated by other getUpdates request' } } : null));
    const p = r.make();
    p.start();
    await until(() => p.problem() === 'conflict');
    await wait(100);
    expect(r.tg.of('getUpdates')).toHaveLength(1);
    expect(r.warns).toHaveLength(1);
    conflict = false;
    await until(() => p.problem() === null);
    p.stop();
    expect(r.tg.of('getUpdates').length).toBeGreaterThan(1);
  });

  it('stops on a 401 and calls no more', async () => {
    const r = rig({ offset: 0 });
    r.tg.script('getUpdates', () => ({ status: 401, body: { ok: false, error_code: 401, description: 'Unauthorized' } }));
    const p = r.make();
    p.start();
    await until(() => p.problem() === 'token-refused');
    await wait(60);
    expect(r.tg.of('getUpdates')).toHaveLength(1);
  });
});

describe('the fake Telegram', () => {
  it('fails a test that calls a method it has no answer for', async () => {
    const tg = fakeTelegram();
    const api = new TelegramApi(async () => '1:x', tg.fetchFn, { baseUrl: 'http://telegram.fake', timeoutMs: 1000 });
    await expect(api.call('sendPhoto', {})).rejects.toThrow(/404/);
    expect(() => tg.check()).toThrow(/no script for sendPhoto/);
    tg.unknown.splice(0);
  });

  it('ends a waiting long poll when it is stopped, without a warning or a handled update', async () => {
    let aborted = false;
    const hanging = ((_url: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
    })) as unknown as typeof fetch;
    const api = new TelegramApi(async () => '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ', hanging, { baseUrl: 'http://telegram.fake', timeoutMs: 60_000 });
    const warns: string[] = [];
    const handled: number[] = [];
    const p = new TelegramPoller({ api, active: () => true, warn: (l) => warns.push(l), handle: async (u) => { handled.push(u.update_id); }, offset: { load: () => 0, save: () => {} }, settings: { pauseMs: 10, seconds: 30, backoffMaxMs: 80 } });
    p.start();
    await wait(30);
    p.stop();
    await until(() => aborted);
    await wait(30);
    expect(warns).toEqual([]);
    expect(handled).toEqual([]);
  });
});
