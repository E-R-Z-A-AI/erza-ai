import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { onTestFinished } from 'vitest';

export interface TelegramCall { method: string; body: Record<string, any>; token: string }
export interface TelegramReply { status?: number; body: unknown }
type Script = (call: TelegramCall) => TelegramReply | null;

const ok = (result: unknown): TelegramReply => ({ body: { ok: true, result } });
const refusedReply: TelegramReply = { status: 401, body: { ok: false, error_code: 401, description: 'Unauthorized' } };

// A Bot API that answers from memory: every call is recorded, and a method with neither a script nor a built-in answer fails the test.
export function fakeTelegram() {
  const calls: TelegramCall[] = [];
  const queue: Record<string, any>[] = [];
  const scripts = new Map<string, Script>();
  const refused = new Set<string>();
  const unknown: string[] = [];
  let nextUpdate = 1;
  let messageId = 100;
  let server: http.Server | null = null;

  const builtIn: Record<string, (body: Record<string, any>) => TelegramReply> = {
    getMe: () => ok({ id: 1, is_bot: true, username: 'erza_test_bot' }),
    getUpdates: (body) => {
      const offset = typeof body.offset === 'number' ? body.offset : 0;
      queue.splice(0, queue.length, ...queue.filter((u) => u.update_id >= offset));
      return ok(queue.slice(0, typeof body.limit === 'number' ? body.limit : 100));
    },
    sendMessage: () => ok({ message_id: ++messageId }),
    editMessageText: () => ok(true),
    answerCallbackQuery: () => ok(true),
  };

  const answer = (path: string, raw: string): TelegramReply => {
    const parts = path.split('/');
    const method = parts.pop() ?? '';
    const token = (parts.pop() ?? '').replace(/^bot/, '');
    const call: TelegramCall = { method, body: raw ? JSON.parse(raw) : {}, token };
    calls.push(call);
    if (refused.has(token)) return refusedReply;
    const scripted = scripts.get(method)?.(call);
    if (scripted) return scripted;
    const fixed = builtIn[method];
    if (fixed) return fixed(call.body);
    unknown.push(method);
    return { status: 404, body: { ok: false, error_code: 404, description: 'Not Found' } };
  };

  const check = () => { if (unknown.length) throw new Error(`fake Telegram: no script for ${[...new Set(unknown)].join(', ')}`); };
  onTestFinished(check);

  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const reply = answer(new URL(String(input)).pathname, typeof init?.body === 'string' ? init.body : '');
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  return {
    calls, refused, unknown, check, fetchFn,
    push: (u: Record<string, unknown>): number => { const id = nextUpdate++; queue.push({ update_id: id, ...u }); return id; },
    script: (method: string, fn: Script) => { scripts.set(method, fn); },
    of: (method: string) => calls.filter((c) => c.method === method),
    async listen(): Promise<string> {
      server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
          const reply = answer(req.url ?? '', raw);
          res.statusCode = reply.status ?? 200;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(reply.body));
        });
      });
      await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    close: () => new Promise<void>((r) => { if (!server) return r(); server.closeAllConnections(); server.close(() => r()); }),
  };
}

export type FakeTelegram = ReturnType<typeof fakeTelegram>;
