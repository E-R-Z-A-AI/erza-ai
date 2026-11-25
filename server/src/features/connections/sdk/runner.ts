import type { Audit } from '../../../shared/audit.ts';
import type { Config } from '../../../shared/config.ts';
import type { ServiceDefinition } from '../definition.ts';
import { Scrub } from '../scrub.ts';
import type { ConnectionRecord, Credentials } from '../store.ts';
import type { CodeConnector, ConnectorContext, ConnectorResult, SecretName } from './connector.ts';
import { createHostGuard, type HostRule } from './host-guard.ts';
import { createNetGateway } from './net.ts';

export interface RunDeps {
  config: Config;
  fetchFn: typeof fetch;
  audit?: Audit;
  log?: (line: string) => void;
  resolve?: (host: string) => Promise<string[]>;
}

type Scrubber = { text(t: string): string; deep<T>(v: T): T };

const SECRETS: Record<ServiceDefinition['auth']['kind'], SecretName[]> = { api_key: ['key'], bearer: ['token'], basic: ['username', 'password'], oauth2: ['access'], aws_sigv4: [], none: [] };

export function rulesOf(def: ServiceDefinition, settings: Readonly<Record<string, string>>): HostRule[] {
  const fill = (h: string) => h.replace(/\{([a-z][a-z0-9_]*)\}/g, (_m, k: string) => settings[k] ?? '');
  // Only a host the person typed into the connection may sit on a private address.
  return (def.network?.hosts ?? []).map((h) => ({ pattern: fill(h), privateOk: Boolean(def.network?.privateHosts) && /\{[a-z]/.test(h) })).filter((r) => r.pattern.length > 0);
}

class Deadline extends Error {}

// One code-connector call: limited, deadlined, given only its own secrets and declared hosts, and scrubbed on the way out.
export async function runCode<T>(a: {
  connector: CodeConnector; def: ServiceDefinition; rec: ConnectionRecord; creds: Credentials; scrub: Scrubber; signal?: AbortSignal; deps: RunDeps; label: string;
  work: (ctx: ConnectorContext) => Promise<T>;
}): Promise<T> {
  const c = a.deps.config;
  const ac = new AbortController();
  const stop = () => ac.abort(a.signal?.reason);
  a.signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => ac.abort(new Deadline(`${a.def.name} did not finish within ${c.connectionSdkCallMs} ms.`)), c.connectionSdkCallMs);
  const auditRow = (action: string, detail: string, outcome: 'ok' | 'denied') => a.deps.audit?.({ actor: 'app', area: 'connections', action, detail, outcome });
  const guard = createHostGuard({ rules: rulesOf(a.def, a.rec.settings), dnsTimeoutMs: c.egressDnsTimeoutMs, ownerPrivate: c.egressPrivateHosts, ...(a.deps.resolve ? { resolve: a.deps.resolve } : {}), audit: (host, why) => auditRow('connector.host-refused', `${a.rec.id} ${a.def.id} ${host}: ${hide(why).slice(0, 200)}`, 'denied') });
  const net = createNetGateway({ guard, fetchFn: a.deps.fetchFn, signal: ac.signal, caps: { timeoutMs: c.connectionTimeoutMs, responseChars: c.connectionResponseChars, sockets: c.connectionSdkSockets, socketBytes: c.connectionSdkSocketBytes, tlsUpgradeMs: c.connectionSdkTlsUpgradeMs } });
  const allowed = new Set(SECRETS[a.def.auth.kind]);
  const concealed: string[] = [];
  const hide = (t: string) => new Scrub(concealed).text(a.scrub.text(t));
  let used = false;
  const ctx: ConnectorContext = {
    connectionId: a.rec.id, settings: Object.freeze({ ...a.rec.settings }), signal: ac.signal, net, limits: { sendBytes: c.connectionSdkSendBytes, items: c.connectionSdkStreamItems, pollMs: c.connectionRetryBaseMs },
    secret(name) {
      if (!allowed.has(name)) throw new Error(`${a.def.name} has no "${name}" secret.`);
      const v = a.creds[name];
      if (!v) throw new Error(`The ${name} for ${a.def.name} is not in the vault. Open Apps and connect it again.`);
      if (!used) { used = true; auditRow('connector.secret-use', `${a.rec.id} ${a.def.id} ${a.label}`, 'ok'); }
      return v;
    },
    conceal(value) { if (value) concealed.push(value); },
    log(line) { a.deps.log?.(hide(`${a.def.name}: ${String(line)}`).slice(0, c.connectionValueChars)); },
  };
  const aborted = new Promise<never>((_r, reject) => ac.signal.addEventListener('abort', () => reject(ac.signal.reason instanceof Error ? ac.signal.reason : new Error('The call was stopped.')), { once: true }));
  aborted.catch(() => {});
  try {
    // Built after the work, so tokens concealed during it are hidden too.
    const result = await Promise.race([a.work(ctx), aborted]);
    return new Scrub(concealed).deep(result);
  } catch (e) {
    throw new Error(hide(e instanceof Error ? e.message : String(e)));
  } finally {
    clearTimeout(timer);
    a.signal?.removeEventListener('abort', stop);
    net.close();
    if (!ac.signal.aborted) ac.abort();
  }
}

// A stream is collected up to the item cap; the output must be plain JSON and fit the response cap.
export async function settle(result: ConnectorResult, config: Config, signal: AbortSignal): Promise<unknown> {
  let output: unknown;
  if ('stream' in result) {
    const items: unknown[] = [];
    let truncated = false;
    for await (const item of result.stream) {
      if (signal.aborted) break;
      if (items.length >= config.connectionSdkStreamItems) { truncated = true; break; }
      items.push(item);
    }
    output = { items, truncated };
  } else output = result.output;
  let text: string | undefined;
  try { text = JSON.stringify(output); } catch { /* not JSON */ }
  if (text === undefined) throw new Error('The connector returned something that is not plain data.');
  if (text.length > config.connectionResponseChars) return { truncated: true, text: text.slice(0, config.connectionResponseChars) };
  return JSON.parse(text);
}
