import net from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALLOWED } from '../../server/src/features/connections/sdk/connectors/redis/index.ts';
import { encode } from '../../server/src/features/connections/sdk/connectors/redis/resp.ts';
import { harness } from '../support/connectors.ts';

const PASS = 'redis-pass-0123456789';
const fake = { server: null as unknown as net.Server, port: 0, commands: [] as Buffer[][], data: new Map<string, Buffer>(), big: false };

// Parses RESP arrays of bulk strings and answers like a tiny Redis.
function parse(buf: Buffer): { args: Buffer[]; rest: Buffer } | null {
  if (buf[0] !== 0x2a) return null;
  let at = buf.indexOf('\r\n');
  if (at < 0) return null;
  const n = Number(buf.subarray(1, at).toString());
  let pos = at + 2;
  const args: Buffer[] = [];
  for (let i = 0; i < n; i++) {
    at = buf.indexOf('\r\n', pos);
    if (at < 0) return null;
    const len = Number(buf.subarray(pos + 1, at).toString());
    if (buf.length < at + 2 + len + 2) return null;
    args.push(buf.subarray(at + 2, at + 2 + len));
    pos = at + 2 + len + 2;
  }
  return { args, rest: buf.subarray(pos) };
}

const bulk = (b: Buffer | null) => (b === null ? Buffer.from('$-1\r\n') : Buffer.concat([Buffer.from(`$${b.length}\r\n`), b, Buffer.from('\r\n')]));
function answer(args: Buffer[]): Buffer {
  const [cmd, ...a] = args.map((x) => x.toString());
  switch (cmd) {
    case 'AUTH': return Buffer.from(a[a.length - 1] === PASS ? '+OK\r\n' : '-WRONGPASS invalid username-password pair\r\n');
    case 'SELECT': return Buffer.from('+OK\r\n');
    case 'GET': return fake.big ? bulk(Buffer.alloc(5000, 120)) : bulk(fake.data.get(a[0]!) ?? null);
    case 'SET': fake.data.set(a[0]!, args[2]!); return Buffer.from('+OK\r\n');
    case 'INCRBY': { const v = Number(fake.data.get(a[0]!)?.toString() ?? 0) + Number(a[1]); fake.data.set(a[0]!, Buffer.from(String(v))); return Buffer.from(`:${v}\r\n`); }
    case 'RPUSH': return Buffer.from(':1\r\n');
    case 'LRANGE': return encode(['a', 'b']);
    case 'SCAN': return Buffer.concat([Buffer.from('*2\r\n'), bulk(Buffer.from('0')), encode(['user:1', 'user:2'])]);
    case 'DEL': return Buffer.from(`:${a.length}\r\n`);
    case 'PUBLISH': return Buffer.from(':2\r\n');
    case 'XREVRANGE': return Buffer.concat([Buffer.from('*1\r\n*2\r\n'), bulk(Buffer.from('5-0')), encode(['f', 'old'])]);
    case 'XRANGE': return Buffer.concat([Buffer.from('*1\r\n*2\r\n'), bulk(Buffer.from('6-0')), encode(['f', 'new'])]);
    default: return Buffer.from(`-ERR unknown command ${cmd}\r\n`);
  }
}

beforeAll(async () => {
  fake.server = net.createServer((sock) => {
    let buf: Buffer = Buffer.alloc(0);
    sock.on('data', (c: Buffer) => {
      buf = Buffer.concat([buf, c]);
      for (let p = parse(buf); p; p = parse(buf)) { fake.commands.push(p.args); buf = p.rest; sock.write(answer(p.args)); }
    });
    sock.on('error', () => {});
  });
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', r));
  fake.port = (fake.server.address() as net.AddressInfo).port;
});
afterAll(() => { fake.server.close(); });
beforeEach(() => { fake.commands = []; fake.data.clear(); fake.big = false; });

const make = (settings: Record<string, string> = {}, env: Record<string, string> = {}, resolve?: (h: string) => Promise<string[]>) =>
  harness('redis', { settings: { host: '127.0.0.1', port: String(fake.port), tls: 'off', db: '2', stream: 'events', ...settings }, creds: { username: 'default', password: PASS }, env, ...(resolve ? { resolve } : {}) });

describe('redis', () => {
  it('runs every action over RESP, and every command sent is on the allowlist', async () => {
    const h = make();
    const run = (a: string, i: Record<string, unknown>) => h.calls.execute('c1', 'redis', a, i);
    expect((await run('set-value', { key: 'k', value: 'hello', ttl_seconds: 60 })).output).toEqual({ ok: true });
    expect((await run('get-value', { key: 'k' })).output).toEqual({ key: 'k', value: 'hello', encoding: 'utf8' });
    expect((await run('increment', { key: 'n', by: 5 })).output).toEqual({ value: 5 });
    expect((await run('list-push', { key: 'l', value: 'x' })).output).toEqual({ length: 1 });
    expect((await run('list-range', { key: 'l' })).output).toEqual({ items: ['a', 'b'] });
    expect((await run('scan-keys', { match: 'user:*' })).output).toEqual({ cursor: '0', keys: ['user:1', 'user:2'] });
    expect((await run('delete-keys', { keys: ['a', 'b'] })).output).toEqual({ deleted: 2 });
    expect((await run('publish-message', { channel: 'c', message: 'hi' })).output).toEqual({ receivers: 2 });
    const words = fake.commands.map((c) => c[0]!.toString());
    expect(words.every((w) => ALLOWED.has(w))).toBe(true);
    expect(words.filter((w) => w === 'SELECT')).toHaveLength(8);
    expect(fake.commands.find((c) => c[0]!.toString() === 'SET')!.map(String)).toEqual(['SET', 'k', 'hello', 'EX', '60']);
  });

  it('an input cannot name another command, and a CR LF in a value stays one length-prefixed argument', async () => {
    const h = make();
    await expect(h.calls.execute('c1', 'redis', 'get-value', { key: 'k', command: 'FLUSHALL' })).rejects.toThrow(/"command" is not an input/);
    await h.calls.execute('c1', 'redis', 'set-value', { key: 'k', value: 'a\r\nFLUSHALL\r\n' });
    const set = fake.commands.find((c) => c[0]!.toString() === 'SET')!;
    expect(set).toHaveLength(3);
    expect(set[2]!.toString()).toBe('a\r\nFLUSHALL\r\n');
    expect(fake.commands.some((c) => c[0]!.toString() === 'FLUSHALL')).toBe(false);
  });

  it('plain text to a public host is refused', async () => {
    const h = make({ host: 'redis.example.com' }, {}, async () => ['93.184.216.34']);
    const out = await h.calls.execute('c1', 'redis', 'get-value', { key: 'k' });
    expect(out.failure).toMatch(/must be encrypted/);
    expect(fake.commands).toHaveLength(0);
  });

  it('delete-keys and publish-message ask first; the password never leaves in an answer', async () => {
    const h = make();
    expect(h.calls.describe('c1', 'redis', 'delete-keys', { keys: ['a'] }).risky).toBe('delete');
    expect(h.calls.describe('c1', 'redis', 'publish-message', { channel: 'c', message: 'm' }).risky).toBe('send');
    expect(h.calls.describe('c1', 'redis', 'get-value', { key: 'k' }).risky).toBeUndefined();
    const wrong = harness('redis', { settings: { host: '127.0.0.1', port: String(fake.port), tls: 'off' }, creds: { username: 'erza', password: 'nope-wrong-pass' } });
    const out = await wrong.calls.execute('c1', 'redis', 'get-value', { key: 'k' });
    expect(out.failure).toMatch(/refused the login/);
    expect(JSON.stringify(out)).not.toContain('nope-wrong-pass');
  });

  it('a reply past the socket byte cap fails', async () => {
    fake.big = true;
    const h = make({}, { ACC_CONNECTION_SDK_SOCKET_BYTES: '1000' });
    expect((await h.calls.execute('c1', 'redis', 'get-value', { key: 'k' })).failure).toMatch(/more than 1000 bytes/);
  });

  it('the stream trigger seeds at the last entry, then reads entries after it', async () => {
    const h = make();
    expect(await h.calls.pollCode(h.rec, h.def, 'stream-entry', undefined)).toEqual({ items: [], next: '5-0' });
    expect(await h.calls.pollCode(h.rec, h.def, 'stream-entry', '5-0')).toEqual({ items: [{ id: '6-0', fields: { f: 'new' } }], next: '6-0' });
    expect(fake.commands.find((c) => c[0]!.toString() === 'XRANGE')!.map(String)).toEqual(['XRANGE', 'events', '(5-0', '+', 'COUNT', '500']);
  });
});
