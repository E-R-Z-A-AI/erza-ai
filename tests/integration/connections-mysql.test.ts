import { randomBytes } from 'node:crypto';
import mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Poller } from '../../server/src/features/connections/poller.ts';
import { makeApp, type TestApp } from '../support/app.ts';

const url = process.env.ACC_TEST_MYSQL_URL;
const table = `svc_${randomBytes(4).toString('hex')}`;

describe.skipIf(!url)('MySQL service connection', () => {
  const target = new URL(url ?? 'mysql://u:p@h:1/d');
  const creds = { username: decodeURIComponent(target.username), password: decodeURIComponent(target.password) };
  const base = { host: target.hostname, port: target.port || '3306', database: target.pathname.slice(1), ssl: 'disable', allow_writes: 'no' };
  let admin: mysql.Connection;

  async function boot(env: Record<string, string> = {}, settings: Record<string, string> = {}, password = creds.password): Promise<TestApp> {
    const app = makeApp({ ACC_VAULT_PASSPHRASE: 'mysql tests passphrase', ...env });
    const store = app.services.serviceConnections.store;
    store.save({ id: 'my', service: 'mysql', name: 'my', auth: 'basic', settings: { ...base, ...settings }, scopes: [], createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false });
    await store.setCredentials('my', { username: creds.username, password });
    return app;
  }
  const calls = (app: TestApp) => app.services.serviceConnections.calls;
  const count = async (where = '1=1') => ((await admin.query(`select count(*) as n from ${table} where ${where}`))[0] as { n: number }[])[0]!.n;

  beforeAll(async () => {
    admin = await mysql.createConnection({ host: base.host, port: Number(base.port), user: creds.username, password: creds.password, database: base.database });
    await admin.query(`create table ${table} (id int auto_increment primary key, name varchar(50) not null, created_at timestamp not null default current_timestamp)`);
    await admin.query(`insert into ${table} (name) values ('alpha'), ('beta'), ('gamma')`);
  });
  afterAll(async () => { await admin.query(`drop table if exists ${table}`); await admin.end(); });

  it('runs a parameterized read and returns plain JSON rows', async () => {
    const app = await boot();
    const out = await calls(app).execute('my', 'mysql', 'query', { sql: `select id, name, created_at from ${table} where name = ?`, params: ['beta'] });
    expect(out.failure).toBeNull();
    const rows = (out.output as { rows: { name: string; created_at: string }[] }).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe('beta');
    expect(typeof rows[0]!.created_at).toBe('string');
  });

  it('never splices parameters into the SQL: an injection string is only a value', async () => {
    const app = await boot();
    const out = await calls(app).execute('my', 'mysql', 'query', { sql: `select * from ${table} where name = ?`, params: [`x'; drop table ${table}; --`] });
    expect((out.output as { rows: unknown[] }).rows).toEqual([]);
    expect(await count()).toBe(3);
  });

  it('refuses changes in a read and a second statement', async () => {
    const app = await boot({}, { allow_writes: 'yes' });
    const insert = await calls(app).execute('my', 'mysql', 'query', { sql: `insert into ${table} (name) values (?)`, params: ['nope'] });
    expect(insert.ok).toBe(false);
    expect(insert.failure).toMatch(/read.only/i);
    const two = await calls(app).execute('my', 'mysql', 'query', { sql: `select 1; insert into ${table} (name) values ('nope2')` });
    expect(two.ok).toBe(false);
    expect(await count("name like 'nope%'")).toBe(0);
  });

  it('refuses the write action until the connection allows writes, then asks for approval and writes', async () => {
    const closed = await boot({}, { allow_writes: 'no' });
    expect(() => calls(closed).describe('my', 'mysql', 'execute', { sql: `delete from ${table}` })).toThrow(/does not allow writes/);
    const open = await boot({}, { allow_writes: 'yes' });
    expect(calls(open).describe('my', 'mysql', 'execute', { sql: 'x' }).risky).toBe('delete');
    const out = await calls(open).execute('my', 'mysql', 'execute', { sql: `insert into ${table} (name) values (?)`, params: ['delta'] });
    expect(out.failure).toBeNull();
    expect((out.output as { count: number }).count).toBe(1);
    expect(await count("name = 'delta'")).toBe(1);
    await admin.query(`delete from ${table} where name = 'delta'`);
  });

  it('caps the rows and says so', async () => {
    const app = await boot({ ACC_CONNECTION_DB_MAX_ROWS: '2' });
    const out = await calls(app).execute('my', 'mysql', 'query', { sql: `select id from ${table} order by id` });
    expect(out.output).toMatchObject({ count: 2, truncated: true });
    expect((out.output as { rows: unknown[] }).rows).toHaveLength(2);
  });

  it('stops a query that runs too long', async () => {
    const app = await boot({ ACC_CONNECTION_TIMEOUT_MS: '1000' });
    const started = Date.now();
    const out = await calls(app).execute('my', 'mysql', 'query', { sql: 'select sleep(5)' });
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(out.ok === false || JSON.stringify(out.output).includes('1')).toBe(true);
  });

  it('refuses parameters that are not plain values, and never repeats the password in an error', async () => {
    const app = await boot();
    expect((await calls(app).execute('my', 'mysql', 'query', { sql: 'select ?', params: [{ a: 1 }] })).failure).toMatch(/text, numbers/i);
    const wrong = await boot({}, {}, 'wrong-PASSWORD-123456');
    const out = await calls(wrong).execute('my', 'mysql', 'query', { sql: 'select 1' });
    expect(out.ok).toBe(false);
    expect(JSON.stringify(out)).not.toContain('wrong-PASSWORD-123456');
  });

  it('watches a table: the first check notes what exists, a new row starts once, and a restart does not repeat it', async () => {
    const app = await boot({}, { watch_table: table, watch_column: 'id' });
    const delivered: { key: string; payload: unknown }[] = [];
    const { catalog, store, config } = { ...app.services.serviceConnections, config: app.config };
    const make = () => new Poller({ config, catalog, store, calls: calls(app), warn: (l) => { throw new Error(l); }, listening: async () => true, deliver: async (e) => { delivered.push({ key: e.key, payload: e.payload }); return 1; } });
    expect(await make().tick(true)).toBe(0);
    await admin.query(`insert into ${table} (name) values ('watched')`);
    expect(await make().tick(true)).toBe(1);
    expect(await make().tick(true)).toBe(0);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]!.payload).toMatchObject({ name: 'watched' });
    await admin.query(`delete from ${table} where name = 'watched'`);
  });
});
