import type { Audit } from '../../../shared/audit.ts';
import type { Config } from '../../../shared/config.ts';
import type { ServiceAction, ServiceDefinition } from '../definition.ts';
import { ConnectionProblem, type CallResult } from '../problem.ts';
import { Scrub, secretsOf } from '../scrub.ts';
import type { ConnectionRecord, Credentials } from '../store.ts';
import type { CodeConnector, ConnectorContext } from './connector.ts';
import { runCode, settle } from './runner.ts';

export interface CodeCallDeps {
  config: Config;
  connector: (id: string) => CodeConnector | undefined;
  fetchFn: typeof fetch;
  creds: (rec: ConnectionRecord, def: ServiceDefinition) => Promise<Credentials>;
  acquire: (rec: ConnectionRecord, def: ServiceDefinition, bucket: string, signal?: AbortSignal) => Promise<() => void>;
  audit?: Audit;
  log?: (line: string) => void;
  resolve?: (host: string) => Promise<string[]>;
}

// A code connector runs behind the same checks as a JSON call: limiter, deadline, declared hosts, its own secrets only, and a scrubbed answer.
export class CodeCalls {
  private readonly d: CodeCallDeps;
  constructor(d: CodeCallDeps) { this.d = d; }

  private async coded<T>(rec: ConnectionRecord, def: ServiceDefinition, label: string, bucket: string, signal: AbortSignal | undefined, work: (connector: CodeConnector, ctx: ConnectorContext) => Promise<T>): Promise<T> {
    const connector = this.d.connector(def.id);
    if (!connector) throw new ConnectionProblem('missing', `ERZA has no code connector for ${def.name}.`);
    const creds = await this.d.creds(rec, def);
    const scrub = new Scrub(secretsOf(creds, def));
    const release = def.limits ? await this.d.acquire(rec, def, bucket, signal) : null;
    const { config, fetchFn, audit, log, resolve } = this.d;
    try {
      return scrub.deep(await runCode({ connector, def, rec, creds, scrub, ...(signal ? { signal } : {}), label, work: (ctx) => work(connector, ctx), deps: { config, fetchFn, ...(audit ? { audit } : {}), ...(log ? { log } : {}), ...(resolve ? { resolve } : {}) } }));
    } catch (e) {
      throw new Error(scrub.text(`${def.name}: ${e instanceof Error ? e.message : String(e)}`));
    } finally { release?.(); }
  }

  async run(rec: ConnectionRecord, def: ServiceDefinition, action: ServiceAction, input: Record<string, unknown>, signal?: AbortSignal): Promise<CallResult> {
    try {
      const output = await this.coded(rec, def, action.id, action.bucket ?? 'default', signal, async (c, ctx) => settle(await c.run(action.id, input, ctx), this.d.config, ctx.signal));
      return { status: 200, ok: true, body: output, output, failure: null };
    } catch (e) {
      if (e instanceof ConnectionProblem) throw e;
      return { status: 0, ok: false, body: null, output: null, failure: e instanceof Error ? e.message : String(e) };
    }
  }

  // A code trigger's page of items and next cursor; 'gone' means start over quietly.
  async poll(rec: ConnectionRecord, def: ServiceDefinition, trigger: string, cursor: string | undefined): Promise<{ items: unknown[]; next?: string } | 'gone'> {
    return this.coded(rec, def, trigger, 'default', undefined, async (c, ctx) => {
      if (!c.poll) throw new Error(`${def.name} has no polling trigger.`);
      const got = await c.poll(trigger, cursor, ctx);
      if (got === 'gone') return got;
      if (!Array.isArray(got?.items) || (got.next !== undefined && typeof got.next !== 'string')) throw new Error('The connector answered a check with something that is not a list of items.');
      const settled = await settle({ output: got.items.slice(0, this.d.config.connectionSdkStreamItems) }, this.d.config, ctx.signal);
      return { items: Array.isArray(settled) ? settled : [], ...(got.next !== undefined ? { next: got.next } : {}) };
    });
  }
}
