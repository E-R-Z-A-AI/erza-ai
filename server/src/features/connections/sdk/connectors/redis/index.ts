import type { ServiceDefinition } from '../../../definition.ts';
import type { CodeConnector, ConnectorContext, ConnectorSocket } from '../../connector.ts';
import { encode, isError, RespReader, type Reply } from './resp.ts';

// The only commands this connector sends; the command word is never taken from an input.
export const ALLOWED = new Set(['AUTH', 'SELECT', 'GET', 'SET', 'INCRBY', 'RPUSH', 'LRANGE', 'SCAN', 'DEL', 'PUBLISH', 'XRANGE', 'XREVRANGE', 'QUIT']);

const str = (title: string, extra: Record<string, unknown> = {}) => ({ type: 'string' as const, title, ...extra });
const KEY = str('Key', { pattern: '^[^\\s]{1,512}$' });
const act = (id: string, title: string, summary: string, properties: Record<string, object>, required: string[], extra: Record<string, unknown> = {}) =>
  ({ id, title, summary, method: 'POST' as const, path: '/', input: { type: 'object' as const, properties, required }, ...extra });

const definition = {
  id: 'redis', name: 'Redis', category: 'data', icon: 'database', docs: 'https://redis.io/docs/latest/commands/',
  summary: 'Read and write keys, lists and channels on your own Redis server, and start a workflow from a stream.',
  baseUrl: '{host}', transport: 'code',
  settings: {
    host: { label: 'Host name or address', pattern: '^[a-z0-9-]+(\\.[a-z0-9-]+)*$', example: 'redis.home.lan' },
    port: { label: 'Port', pattern: '^[0-9]{1,5}$', example: '6379' },
    db: { label: 'Database number', pattern: '^[0-9]{1,2}$', example: '0', optional: true },
    tls: { label: 'Encryption (implicit or off)', pattern: '^(implicit|off)$', example: 'implicit' },
    stream: { label: 'Stream key the trigger watches', pattern: '^[^\\s]{1,512}$', example: 'events', optional: true },
  },
  auth: { kind: 'basic', labels: { username: 'ACL user (default for the built-in user)', password: 'Password' } },
  setup: { console: 'https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/', steps: [
    'Create an ACL user for ERZA that may run only GET, SET, INCRBY, RPUSH, LRANGE, SCAN, DEL, PUBLISH and XRANGE on the keys it needs, or use the default user with its password.',
    'Use encryption (implicit TLS) for any server outside your own network; plain connections are allowed only to a private address.',
    'Enter the host, port, database number and the user name and password.',
  ] },
  network: { hosts: ['{host}'], privateHosts: true },
  limits: { buckets: { default: { perMinute: 600 } }, concurrent: 2 },
  actions: [
    act('get-value', 'Read a value', 'Reads the value stored at a key, as text when it is text and base64 otherwise.', { key: KEY }, ['key'], { untrusted: true }),
    act('set-value', 'Store a value', 'Stores a value at a key, replacing what was there, with an optional time to live.', { key: KEY, value: str('Value'), encoding: str('Value encoding (utf8 or base64)', { enum: ['utf8', 'base64'] }), ttl_seconds: { type: 'integer', title: 'Expires after seconds' } }, ['key', 'value'], { idempotent: true }),
    act('increment', 'Increment a counter', 'Adds a whole number (1 if not given) to the counter stored at a key and returns it.', { key: KEY, by: { type: 'integer', title: 'Add' } }, ['key']),
    act('list-push', 'Append to a list', 'Appends a value to the end of the list stored at a key and returns its length.', { key: KEY, value: str('Value') }, ['key', 'value']),
    act('list-range', 'Read a list', 'Reads items of the list stored at a key, from the first index to the last, capped.', { key: KEY, start: { type: 'integer', title: 'From index' }, stop: { type: 'integer', title: 'To index' } }, ['key'], { untrusted: true }),
    act('scan-keys', 'Find keys', 'Finds keys matching a pattern a page at a time, never blocking the server like KEYS.', { match: str('Pattern (for example user:*)'), cursor: str('Cursor from the last page') }, []),
    act('delete-keys', 'Delete keys', 'Deletes the given keys and everything stored at them, and returns how many existed.', { keys: { type: 'array', title: 'Keys' } }, ['keys'], { risky: 'delete' }),
    act('publish-message', 'Publish to a channel', 'Publishes a message to a channel, reaching every client subscribed to it.', { channel: KEY, message: str('Message') }, ['channel', 'message'], { risky: 'send' }),
  ],
  triggers: [{ kind: 'polling', id: 'stream-entry', title: 'New stream entry', summary: 'Starts for each entry added to the watched stream after the workflow was switched on.', request: { path: '/' }, idPath: 'id' }],
} as unknown as ServiceDefinition;

const text = (r: Reply): unknown => (Buffer.isBuffer(r) ? r.toString('utf8') : Array.isArray(r) ? r.map(text) : r);
const value = (r: Reply) => {
  if (!Buffer.isBuffer(r)) return { value: r, encoding: 'utf8' };
  const t = r.toString('utf8');
  return Buffer.from(t, 'utf8').equals(r) ? { value: t, encoding: 'utf8' } : { value: r.toString('base64'), encoding: 'base64' };
};
const entry = (e: Reply) => { const [id, kv] = e as [Buffer, Buffer[]]; const fields: Record<string, string> = {}; for (let i = 0; i + 1 < kv.length; i += 2) fields[kv[i]!.toString('utf8')] = kv[i + 1]!.toString('utf8'); return { id: id.toString('utf8'), fields }; };

class Session {
  private readonly reader: RespReader;
  private readonly sock: ConnectorSocket;
  constructor(sock: ConnectorSocket) { this.sock = sock; this.reader = new RespReader(sock); }
  async send(args: (string | Buffer)[]): Promise<Reply> {
    if (!ALLOWED.has(String(args[0]))) throw new Error(`${String(args[0])} is not a command this connector sends.`);
    await this.sock.write(encode(args));
    return this.reader.reply();
  }
  async must(args: (string | Buffer)[]): Promise<Reply> {
    const r = await this.send(args);
    if (isError(r)) throw new Error(`Redis refused ${String(args[0])}: ${r.error}`);
    return r;
  }
}

async function open(ctx: ConnectorContext): Promise<{ s: Session; sock: ConnectorSocket }> {
  const port = Number(ctx.settings.port);
  const tls = ctx.settings.tls === 'off' ? 'off' : 'implicit';
  const user = ctx.secret('username');
  const pass = ctx.secret('password');
  const sock = await ctx.net.connect({ host: ctx.settings.host ?? '', port, tls });
  const s = new Session(sock);
  const auth = await s.send(['AUTH', user, pass]);
  // Before Redis 6 AUTH takes the password alone, which is the default user.
  if (isError(auth) && user === 'default') await s.must(['AUTH', pass]);
  else if (isError(auth)) throw new Error(`Redis refused the login: ${auth.error}`);
  if (ctx.settings.db && ctx.settings.db !== '0') await s.must(['SELECT', ctx.settings.db]);
  return { s, sock };
}

async function withSession<T>(ctx: ConnectorContext, work: (s: Session) => Promise<T>): Promise<T> {
  const { s, sock } = await open(ctx);
  try { return await work(s); } finally { sock.close(); }
}

const bytesOf = (v: unknown, encoding: unknown, max: number): Buffer => {
  const b = encoding === 'base64' ? Buffer.from(String(v), 'base64') : Buffer.from(String(v), 'utf8');
  if (b.length > max) throw new Error(`The value is larger than ${max} bytes.`);
  return b;
};

export const redis: CodeConnector = {
  definition,
  async run(action, input, ctx) {
    const cap = ctx.limits.items;
    return { output: await withSession(ctx, async (s) => {
      switch (action) {
        case 'get-value': return { key: input.key, ...value(await s.must(['GET', String(input.key)])) };
        case 'set-value': {
          const args: (string | Buffer)[] = ['SET', String(input.key), bytesOf(input.value, input.encoding, ctx.limits.sendBytes)];
          if (typeof input.ttl_seconds === 'number' && input.ttl_seconds > 0) args.push('EX', String(Math.floor(input.ttl_seconds)));
          return { ok: text(await s.must(args)) === 'OK' };
        }
        case 'increment': return { value: await s.must(['INCRBY', String(input.key), String(Math.trunc(Number(input.by ?? 1)))]) };
        case 'list-push': return { length: await s.must(['RPUSH', String(input.key), bytesOf(input.value, 'utf8', ctx.limits.sendBytes)]) };
        case 'list-range': {
          const start = Math.trunc(Number(input.start ?? 0));
          const asked = input.stop === undefined ? start + cap - 1 : Math.trunc(Number(input.stop));
          const stop = asked < 0 || asked - start >= cap ? start + cap - 1 : asked;
          return { items: text(await s.must(['LRANGE', String(input.key), String(start), String(stop)])) };
        }
        case 'scan-keys': {
          const [next, keys] = await s.must(['SCAN', String(input.cursor ?? '0'), 'MATCH', String(input.match ?? '*'), 'COUNT', String(cap)]) as [Buffer, Buffer[]];
          return { cursor: next.toString('utf8'), keys: keys.slice(0, cap).map((k) => k.toString('utf8')) };
        }
        case 'delete-keys': {
          const keys = Array.isArray(input.keys) ? input.keys.map(String).slice(0, cap) : [];
          if (!keys.length) throw new Error('Give at least one key to delete.');
          return { deleted: await s.must(['DEL', ...keys]) };
        }
        case 'publish-message': return { receivers: await s.must(['PUBLISH', String(input.channel), bytesOf(input.message, 'utf8', ctx.limits.sendBytes)]) };
        default: throw new Error(`Redis has no action ${action}.`);
      }
    }) };
  },
  async poll(trigger, cursor, ctx) {
    if (trigger !== 'stream-entry') throw new Error(`Redis has no trigger ${trigger}.`);
    const key = ctx.settings.stream;
    if (!key) throw new Error('Set the stream key on the connection to use this trigger.');
    return withSession(ctx, async (s) => {
      if (!cursor) {
        const last = await s.must(['XREVRANGE', key, '+', '-', 'COUNT', '1']) as Reply[];
        return { items: [], ...(last.length ? { next: entry(last[0]!).id } : { next: '0-0' }) };
      }
      const items = (await s.must(['XRANGE', key, `(${cursor}`, '+', 'COUNT', String(ctx.limits.items)]) as Reply[]).map(entry);
      return { items, ...(items.length ? { next: items[items.length - 1]!.id } : { next: cursor }) };
    });
  },
};
