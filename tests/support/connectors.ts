import fs from 'node:fs';
import path from 'node:path';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { ServiceCalls } from '../../server/src/features/connections/calls.ts';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import type { ServiceDefinition } from '../../server/src/features/connections/definition.ts';
import type { OAuthFlow } from '../../server/src/features/connections/oauth.ts';
import type { Evidence } from '../../server/src/features/connections/sdk/quality.ts';
import { replayFetch, type Fixture } from '../../server/src/features/connections/sdk/testing/replay.ts';
import type { ConnectionRecord, ConnectionStore, Credentials } from '../../server/src/features/connections/store.ts';
import { tempDir } from './fixture.ts';

export const FIXTURES = path.join(import.meta.dirname, '../fixtures/connectors');
export const STUDIES = path.join(import.meta.dirname, '../../docs/technical/connector-studies');

export interface Harness { calls: ServiceCalls; catalog: ServiceCatalog; def: ServiceDefinition; seen: { url: string; init?: RequestInit }[]; rows: AuditNote[]; logs: string[]; rec: ConnectionRecord }

// A ServiceCalls over the real catalogue with one connection, answering only from recorded fixtures unless a fetch is given.
export function harness(service: string, o: { settings?: Record<string, string>; creds: Credentials; scopes?: string[]; env?: Record<string, string>; fetchFn?: typeof fetch; oauth?: Partial<OAuthFlow>; resolve?: (h: string) => Promise<string[]> }): Harness {
  const config = loadConfig({ ACC_DATA_DIR: tempDir(`conn-${service}`), ACC_CONNECTION_RETRY_BASE_MS: '10', ...o.env });
  const catalog = new ServiceCatalog(null);
  const def = catalog.get(service);
  if (!def) throw new Error(`no service ${service}`);
  const rec: ConnectionRecord = { id: 'c1', service, name: 'c1', auth: def.auth.kind, settings: o.settings ?? {}, scopes: o.scopes ?? [], createdAt: '', reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false };
  const store = { get: (id: string) => (id === 'c1' ? rec : undefined), credentials: async () => o.creds } as unknown as ConnectionStore;
  const seen: Harness['seen'] = [];
  const rows: AuditNote[] = [];
  const logs: string[] = [];
  const oauth = { fresh: async () => o.creds, refresh: async () => o.creds, ...o.oauth } as unknown as OAuthFlow;
  const calls = new ServiceCalls({ config, catalog, store, oauth, audit: (r) => rows.push(r), log: (l) => logs.push(l), fetchFn: o.fetchFn ?? replayFetch(path.join(FIXTURES, service), seen), ...(o.resolve ? { resolve: o.resolve } : {}) });
  return { calls, catalog, def, seen, rows, logs, rec };
}

export function evidenceOf(service: string, studyOk: boolean): Evidence {
  const dir = path.join(FIXTURES, service);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
  return {
    fixtures: files.map((f) => { const fx = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Fixture & { action?: string }; return { action: fx.action ?? f.replace(/(--[^.]+)?\.json$/, ''), source: fx.source, body: fx.response?.body }; }),
    studyFile: studyOk,
  };
}
