import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Poller } from '../../server/src/features/connections/poller.ts';
import { makeApp, type TestApp } from '../support/app.ts';

const url = process.env.ACC_TEST_POSTGRES_URL;
const table = `svc_${randomBytes(4).toString('hex')}`;

describe.skipIf(!url)('Postgres service connection', () => {
  const admin = postgres(url ?? 'postgres://unused', { max: 1, onnotice: () => {} });
  const target = new URL(url ?? 'postgres://u:p@h:1/d');
  const creds = { username: decodeURIComponent(target.username), password: decodeURIComponent(target.password) };
  const base = { host: target.hostname, port: target.port || '5432', database: target.pathname.slice(1), ssl: 'disable', allow_writes: 'no' };

  async function boot(env: Record<string, string> = {}, settings: Record<string, string> = {}, password = creds.password): Promise<TestApp> {
    const app = makeApp({ ACC_VAULT_PASSPHRASE: 'postgres tests passphrase', ...env });
    const store = app.services.serviceConnections.store;
    store.save({ id: 'pg', service: 'postgres', name: 'pg', auth: 'basic', settings: { ...base, ...settings }, scopes: [], createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false });
    await store.setCredentials('pg', { username: creds.username, password });
    return app;
  }
  const calls = (app: TestApp) => app.services.serviceConnections.calls;

  beforeAll(async () => {
    await admin.unsafe(`create table ${table} (id serial primary key, name text not null, created_at timestamptz not null default now())`);
    await admin.unsafe(`insert into ${table} (name) values ('alpha'), ('beta'), ('gamma')`);
  });
  afterAll(async () => { await admin.unsafe(`drop table if exists ${table}`); await admin.end({ timeout: 2 }); });

  it('runs a parameterized read and returns plain JSON rows', async () => {
    const app = await boot();
    const out = await calls(app).execute('pg', 'postgres', 'query', { sql: `select id, name, created_at from ${table} where name = $1`, params: ['beta'] });
    expect(out.failure).toBeNull();
    const rows = (out.output as { rows: { name: string; created_at: string }[] }).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe('beta');
    expect(typeof rows[0]!.created_at).toBe('string');
  });

  it('never splices parameters into the SQL: an injection string is only a value', async () => {
    const app = await boot();
    const evil = `x'; drop table ${table}; --`;
    const out = await calls(app).execute('pg', 'postgres', 'query', { sql: `select * from ${table} where name = $1`, params: [evil] });
    expect((out.output as { rows: unknown[] }).rows).toEqual([]);
    expect(await admin.unsafe(`select count(*)::int as n from ${table}`)).toMatchObject([{ n: 3 }]);
  });

  it('refuses changes in a read, including a trick that ends the read-only transaction', async () => {
    const app = await boot({}, { allow_writes: 'yes' });
    const insert = await calls(app).execute('pg', 'postgres', 'query', { sql: `insert into ${table} (name) values ($1)`, params: ['nope'] });
    expect(insert.ok).toBe(false);
    expect(insert.failure).toMatch(/read-only/i);
    const trick = await calls(app).execute('pg', 'postgres', 'query', { sql: `select 1; commit; insert into ${table} (name) values ('nope2')` });
    expect(trick.ok).toBe(false);
    expect(await admin.unsafe(`select count(*)::int as n from ${table} where name like 'nope%'`)).toMatchObject([{ n: 0 }]);
  });

  it('refuses the write action until the connection allows writes, then asks for approval and writes', async () => {
    const closed = await boot({}, { allow_writes: 'no' });
    expect(() => calls(closed).describe('pg', 'postgres', 'execute', { sql: `delete from ${table}` })).toThrow(/does not allow writes/);
    const open = await boot({}, { allow_writes: 'yes' });
    expect(calls(open).describe('pg', 'postgres', 'execute', { sql: 'x' }).risky).toBe('delete');
    const out = await calls(open).execute('pg', 'postgres', 'execute', { sql: `insert into ${table} (name) values ($1) returning id`, params: ['delta'] });
    expect(out.failure).toBeNull();
    expect((out.output as { count: number }).count).toBe(1);
    await admin.unsafe(`delete from ${table} where name = 'delta'`);
  });

  it('caps the rows and says so', async () => {
    const app = await boot({ ACC_CONNECTION_DB_MAX_ROWS: '2' });
    const out = await calls(app).execute('pg', 'postgres', 'query', { sql: `select id from ${table} order by id` });
    expect(out.output).toMatchObject({ count: 2, truncated: true });
    expect((out.output as { rows: unknown[] }).rows).toHaveLength(2);
  });

  it('stops a query that runs too long', async () => {
    const app = await boot({ ACC_CONNECTION_TIMEOUT_MS: '1000' });
    const started = Date.now();
    const out = await calls(app).execute('pg', 'postgres', 'query', { sql: 'select pg_sleep(5)' });
    expect(out.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it('refuses parameters that are not plain values, and never repeats the password in an error', async () => {
    const app = await boot();
    expect((await calls(app).execute('pg', 'postgres', 'query', { sql: 'select $1::text', params: [{ a: 1 }] })).failure).toMatch(/plain|text, numbers/i);
    const wrong = await boot({}, {}, 'wrong-PASSWORD-123456');
    const out = await calls(wrong).execute('pg', 'postgres', 'query', { sql: 'select 1' });
    expect(out.ok).toBe(false);
    expect(JSON.stringify(out)).not.toContain('wrong-PASSWORD-123456');
  });

  it('watches a table: the first check notes what exists, a new row starts once, and a restart does not repeat it', async () => {
    const app = await boot({}, { watch_table: table, watch_column: 'id' });
    const delivered: { key: string; payload: unknown }[] = [];
    const { catalog, store, config } = { ...app.services.serviceConnections, config: app.config };
    const make = () => new Poller({ config, catalog, store, calls: calls(app), warn: (l) => { throw new Error(l); }, listening: async () => true, deliver: async (e) => { delivered.push({ key: e.key, payload: e.payload }); return 1; } });
    expect(await make().tick(true)).toBe(0);
    await admin.unsafe(`insert into ${table} (name) values ('watched')`);
    expect(await make().tick(true)).toBe(1);
    expect(await make().tick(true)).toBe(0);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]!.payload).toMatchObject({ name: 'watched' });
    await admin.unsafe(`delete from ${table} where name = 'watched'`);
  });
});
