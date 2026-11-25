// Records one live call of a built-in JSON service as a fixture, with every secret replaced. Run it yourself, by hand:
//   node scripts/connectors-record.ts --live <service> <action> '<input json>' --settings '<json>' --secret <field>=<ENV_NAME> [--out <dir>]
// The credential is read from the named environment variable, never from the command line. Code connectors are not recorded.
import fs from 'node:fs';
import path from 'node:path';
import { ServiceCalls } from '../server/src/features/connections/calls.ts';
import { ServiceCatalog } from '../server/src/features/connections/catalog.ts';
import { toFixture } from '../server/src/features/connections/sdk/testing/record.ts';
import type { ConnectionRecord, ConnectionStore, Credentials } from '../server/src/features/connections/store.ts';
import type { OAuthFlow } from '../server/src/features/connections/oauth.ts';
import { loadConfig } from '../server/src/shared/config.ts';
import { egressFetch } from '../server/src/shared/net-guard/index.ts';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (!args.includes('--live') || !process.stdin.isTTY || process.env.CI) {
  console.error('This makes a real call with your credentials. Run it by hand in a terminal with --live.');
  process.exit(2);
}
const VALUED = new Set(['--settings', '--secret', '--out']);
const [service, action, inputJson] = args.filter((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1] ?? ''));
const secret = flag('--secret');
if (!service || !action || !secret || !/^(key|token|username|password|access)=[A-Z_][A-Z0-9_]*$/.test(secret)) { console.error('Give the service, the action and --secret <field>=<ENV_NAME>.'); process.exit(2); }
const [field, envName] = secret.split('=') as [keyof Credentials, string];
const value = process.env[envName];
if (!value) { console.error(`${envName} is not set.`); process.exit(2); }

const config = loadConfig();
const catalog = new ServiceCatalog(null);
const def = catalog.get(service);
if (!def || def.transport !== 'http') { console.error(`${service} is not a built-in JSON service.`); process.exit(2); }
const creds: Credentials = { [field]: value };
const rec: ConnectionRecord = { id: 'record', service, name: 'record', auth: def.auth.kind, settings: JSON.parse(flag('--settings') ?? '{}') as Record<string, string>, scopes: def.actions.flatMap((a) => a.scopes ?? []), createdAt: '', reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false };
let seen: { url: string; method: string; res: Response; text: string } | null = null;
const live = egressFetch(config);
const recording: typeof fetch = async (input, init) => {
  const res = await live(input, init);
  const text = await res.clone().text();
  seen = { url: String(input), method: init?.method ?? 'GET', res, text };
  return res;
};
const store = { get: () => rec, credentials: async () => creds } as unknown as ConnectionStore;
const oauth = { fresh: async () => creds, refresh: async () => creds } as unknown as OAuthFlow;
const calls = new ServiceCalls({ config, catalog, store, oauth, fetchFn: recording });
await calls.execute('record', service, action, JSON.parse(inputJson ?? '{}') as Record<string, unknown>).catch((e: unknown) => console.error(String(e)));
if (!seen) { console.error('No request was made.'); process.exit(1); }
const s = seen as { url: string; method: string; res: Response; text: string };
let body: unknown = s.text;
try { body = JSON.parse(s.text); } catch { /* kept as text */ }
const fixture = { ...toFixture({ url: s.url, method: s.method, status: s.res.status, headers: (h) => s.res.headers.get(h) ?? undefined, body, secrets: [value], keepHeaders: def.actions.find((a) => a.id === action)?.output?.headers ?? [] }), action };
const out = flag('--out') ?? path.join(import.meta.dirname, '..', 'tests', 'fixtures', 'connectors', service);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, `${action}.json`), `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`Wrote ${path.join(out, `${action}.json`)}. Read it before committing.`);
