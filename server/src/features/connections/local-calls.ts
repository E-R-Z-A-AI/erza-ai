import type { Config } from '../../shared/config.ts';
import { runSql as runPg } from './database.ts';
import type { ServiceAction, ServiceDefinition } from './definition.ts';
import { buildRequest } from './mapping.ts';
import { runSql as runMy } from './mysql.ts';
import type { CallResult } from './problem.ts';
import { Scrub, secretsOf } from './scrub.ts';
import { presignV4 } from './sigv4.ts';
import type { ConnectionRecord, Credentials } from './store.ts';

const PRESIGN_MAX_SECONDS = 604_800;

// Calls that never go through HTTP: a database query and a presigned object link.
export async function localCall(config: Config, creds: Credentials, rec: ConnectionRecord, def: ServiceDefinition, action: ServiceAction, input: Record<string, unknown>): Promise<CallResult> {
  const scrub = new Scrub(secretsOf(creds, def));
  try {
    let output: unknown;
    if (action.db) {
      const r = await (def.transport === 'mysql' ? runMy : runPg)(config, rec.settings, creds, String(input.sql), Array.isArray(input.params) ? input.params : [], action.db === 'write');
      output = { rows: r.rows, count: r.count, truncated: r.truncated };
    } else {
      const asked = typeof input.expires_seconds === 'number' ? input.expires_seconds : config.connectionPresignSeconds;
      const expires = Math.min(Math.max(1, Math.floor(asked)), PRESIGN_MAX_SECONDS);
      const url = presignV4({ accessKey: creds.username ?? '', secretKey: creds.password ?? '', region: rec.settings.region ?? '', service: def.auth.kind === 'aws_sigv4' ? def.auth.service : 's3', now: new Date() }, { url: buildRequest(def.baseUrl, action, input, rec.settings).url, expiresSeconds: expires });
      output = { url, expires_in_seconds: expires };
    }
    return { status: 200, ok: true, body: output, output: scrub.deep(output), failure: null };
  } catch (e) {
    return { status: 0, ok: false, body: null, output: null, failure: scrub.text(`${def.name}: ${e instanceof Error ? e.message : String(e)}`) };
  }
}
