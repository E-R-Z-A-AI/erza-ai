import { readTruncated } from '../../shared/read-capped.ts';
import type { Config } from '../../shared/config.ts';
import type { ServiceCatalog } from './catalog.ts';
import { hostsOf, scopesOf, type ServiceAction, type ServiceDefinition, type ServiceTrigger } from './definition.ts';
import { watchRows as watchPg } from './database.ts';
import { localCall } from './local-calls.ts';
import { watchRows as watchMy } from './mysql.ts';
import { baseOf, buildRequest, dig, extract, inputProblems, type SendRequest } from './mapping.ts';
import { NeedsReconnect, type OAuthFlow } from './oauth.ts';
import { parseXml } from './xml.ts';
import { Scrub, secretsOf } from './scrub.ts';

export { Scrub };
import { signV4 } from './sigv4.ts';
import type { ConnectionRecord, ConnectionStore, Credentials } from './store.ts';
import type { FileRef } from '../../../../contracts/files.ts';
import type { Scope } from '../access/index.ts';
import type { FileStore } from '../files/index.ts';
import type { Audit } from '../../shared/audit.ts';
import { createLimiter, LimitRefused, type Limiter } from './sdk/limiter.ts';
import { readPages } from './sdk/paginate.ts';
import { CodeCalls } from './sdk/code-calls.ts';
import { ConnectionProblem, type CallResult } from './problem.ts';
import { DEFAULT_RETRY, pause, retryDecision } from './sdk/retry.ts';

export { ConnectionProblem, type CallResult };

// hosts: every host a code connector may reach, so the policy checks each one.
export interface PreparedCall { url: string; host: string; hosts?: string[]; risky: ServiceAction['risky'] | undefined; service: string; title: string; preview: string }
// What the retry rule and the limiter need to know about the call; a trigger or a check sends none of it.
export interface SendMeta { risky?: ServiceAction['risky']; idempotent?: boolean; bucket?: string; headers?: string[] }
type Answer = { status: number; ok: boolean; body: unknown; headers?: Record<string, string> };
// The service could not be reached or did not answer in time; the retry rule may try again.
class Unreachable extends Error {}
type Values = Record<string, unknown>;

// files: present only while ACC_WORKFLOW_FILES is on; a call that moves files fails without it.
export interface CallDeps { config: Config; catalog: ServiceCatalog; store: ConnectionStore; oauth: OAuthFlow; fetchFn?: typeof fetch; files?: () => Pick<FileStore, 'put' | 'open' | 'stat'> | null; audit?: Audit; limiter?: Limiter; log?: (line: string) => void; resolve?: (host: string) => Promise<string[]> }
// Who the call runs for: the file store opens and keeps files only in this scope.
export interface CallFiles { scope: Scope; runId: string; nodeId: string }
type Download = (res: Response) => Promise<FileRef>;

// Every call to a connected service goes through here: the connection, its scopes and the action's input are checked, the token is applied last and kept out of everything returned.
export class ServiceCalls {
  private readonly d: CallDeps;
  private readonly fetchFn: typeof fetch;
  private readonly limiter: Limiter;
  private readonly code: CodeCalls;

  constructor(d: CallDeps) {
    this.d = d;
    this.fetchFn = d.fetchFn ?? fetch;
    this.limiter = d.limiter ?? createLimiter({ queueMax: d.config.connectionLimiterQueue, waitMaxMs: d.config.connectionLimiterWaitMs });
    this.code = new CodeCalls({ config: d.config, connector: (id) => d.catalog.connector(id), fetchFn: this.fetchFn, creds: (rec, def) => this.credsOf(rec, def), acquire: (rec, def, bucket, signal) => this.acquire(rec, def, bucket, signal), ...(d.audit ? { audit: d.audit } : {}), ...(d.log ? { log: d.log } : {}), ...(d.resolve ? { resolve: d.resolve } : {}) });
  }

  private resolve(connectionId: string, serviceId?: string): { rec: ConnectionRecord; def: ServiceDefinition } {
    const rec = this.d.store.get(connectionId);
    if (!rec) throw new ConnectionProblem('missing', `Choose the account this step uses: ${connectionId ? 'the one it had is not connected any more' : 'none is chosen yet'}. Open Apps and connect ${this.d.catalog.get(serviceId ?? '')?.name ?? serviceId ?? 'the service'} if it is not listed.`);
    const def = this.d.catalog.get(rec.service);
    if (!def) throw new ConnectionProblem('missing', `ERZA no longer knows the service ${rec.service}.`);
    if (serviceId && rec.service !== serviceId) throw new ConnectionProblem('missing', `The connection "${rec.name}" is for ${def.name}, not ${serviceId}.`);
    if (rec.reconnect) throw new ConnectionProblem('reconnect', `${rec.name} needs to be connected again: ${rec.reconnect} Open Apps to connect it.`);
    return { rec, def };
  }

  // The reason a step cannot run yet, in words a person can act on; null when the connection is ready for it.
  problem(connectionId: string, serviceId: string, actionId?: string): string | null {
    try {
      const { rec, def } = this.resolve(connectionId, serviceId);
      const need = rec.auth === 'oauth2' ? (actionId ? def.actions.find((a) => a.id === actionId)?.scopes : undefined) ?? [] : [];
      const missing = need.filter((s) => !rec.scopes.includes(s));
      return missing.length ? `${rec.name} was connected without the permission ${missing.join(', ')}. Disconnect it and connect it again with this action ticked.` : null;
    } catch (e) { return e instanceof ConnectionProblem ? e.message : String(e); }
  }

  action(def: ServiceDefinition, id: string): ServiceAction {
    const a = def.actions.find((x) => x.id === id);
    if (!a) throw new ConnectionProblem('input', `${def.name} has no action "${id}".`);
    return a;
  }

  // What publishing needs to list an action's reach without running it; host is '*' when the address cannot be read from the connection alone.
  reach(connectionId: string, serviceId: string, actionId: string): { host: string; risk: NonNullable<ServiceAction['risky']> | null; scopes: string[] } {
    const { rec, def } = this.resolve(connectionId, serviceId);
    const action = this.action(def, actionId);
    let host = '*';
    if (def.transport === 'code') return { host: hostsOf(def, rec.settings)[0] ?? '*', risk: action.risky ?? null, scopes: scopesOf(action) };
    try { host = new URL(def.baseUrl.replace(/\{([a-z][a-z0-9_]*)\}/g, (_m, k: string) => rec.settings[k] ?? 'x')).hostname; } catch { /* the address is only known at run time */ }
    return { host, risk: action.risky ?? null, scopes: scopesOf(action) };
  }

  describe(connectionId: string, serviceId: string, actionId: string, input: Values): PreparedCall {
    const { rec, def } = this.resolve(connectionId, serviceId);
    const action = this.action(def, actionId);
    const scope = this.problem(connectionId, serviceId, actionId);
    if (scope) throw new ConnectionProblem('scope', scope);
    const bad = inputProblems(action.input, input);
    if (bad.length) throw new ConnectionProblem('input', `${def.name}: ${action.title}: ${bad.join(' ')}`);
    if (action.db === 'write' && rec.settings.allow_writes !== 'yes') throw new ConnectionProblem('scope', `${rec.name} does not allow writes. Set "Allow writes" to yes on the connection to use this action.`);
    const preview = JSON.stringify(input).slice(0, this.d.config.workflowApprovalPreviewChars);
    if (def.transport === 'code') {
      const hosts = hostsOf(def, rec.settings);
      if (!hosts.length) throw new ConnectionProblem('input', `${def.name}: the connection names no host to reach.`);
      return { url: `https://${hosts[0]}/`, host: hosts[0]!, hosts, risky: action.risky, service: def.name, title: action.title, preview };
    }
    const built = buildRequest(def.baseUrl, action, input, rec.settings);
    return { url: built.url, host: new URL(built.url).hostname, risky: action.risky, service: def.name, title: action.title, preview };
  }

  async execute(connectionId: string, serviceId: string, actionId: string, input: Values, signal?: AbortSignal, files?: CallFiles): Promise<CallResult> {
    const { rec, def } = this.resolve(connectionId, serviceId);
    this.describe(connectionId, serviceId, actionId, input);
    const action = this.action(def, actionId);
    if (def.transport === 'code') return this.code.run(rec, def, action, input, signal);
    if (action.db || action.local) return localCall(this.d.config, await this.d.store.credentials(rec.id), rec, def, action, input);
    const moves = action.files?.upload || action.files?.download;
    const store = this.d.files?.() ?? null;
    if (moves && (!store || !files)) throw new Error('Files are not available here.');
    if (action.files?.upload?.as === 'multipart' && def.auth.kind === 'aws_sigv4') throw new Error(`${def.name} signs each request, and a multipart form cannot be signed; upload the file as the raw body instead.`);
    const request: SendRequest = buildRequest(def.baseUrl, action, input, rec.settings);
    if (new URL(request.url).host !== new URL(baseOf(def.baseUrl, rec.settings)).host) throw new Error(`${def.name}: the request would leave the service's address, so it was not sent.`);
    if (action.files?.upload) await this.attach(store!, request, action.files.upload, input, files!);
    const download: Download | undefined = action.files?.download ? (res) => store!.put(files!.scope, res.headers.get('content-disposition')?.match(/filename="?([^";]+)/i)?.[1] ?? `${action.id}-download`, res.headers.get('content-type') ?? '', res.body ?? new Response('').body!, { source: 'download', runId: files!.runId, nodeId: files!.nodeId }) : undefined;
    const meta: SendMeta = { risky: action.risky, idempotent: action.idempotent ?? false, ...(action.bucket ? { bucket: action.bucket } : {}), ...(action.output?.headers ? { headers: action.output.headers } : {}) };
    const p = action.paginate;
    const res = p
      ? await readPages(p, input, { pages: this.d.config.connectionActionPages, items: this.d.config.connectionActionItems }, (query) => this.send(rec, def, buildRequest(def.baseUrl, { ...action, query: { ...action.query, ...query } }, input, rec.settings), signal, undefined, meta))
      : await this.send(rec, def, request, signal, download, meta);
    const f = def.failure;
    const failure = !res.ok ? `${def.name} answered ${res.status}: ${(typeof res.body === 'string' ? res.body : JSON.stringify(res.body) ?? '').slice(0, this.d.config.workflowApprovalPreviewChars)}` : f && (f.equals === undefined ? dig(res.body, f.path) !== undefined : dig(res.body, f.path) === f.equals) ? `${def.name} refused: ${String((f.messagePath && dig(res.body, f.messagePath)) || 'no reason given')}.` : null;
    return { status: res.status, body: res.body, ok: failure === null, failure, output: failure === null ? (download ? res.body : withHeaders(extract(res.body, action.output), res.headers)) : null };
  }

  // The file input is opened in the run's own scope, so a file of another scope reads as missing.
  private async attach(store: Pick<FileStore, 'open' | 'stat'>, request: SendRequest, upload: NonNullable<NonNullable<ServiceAction['files']>['upload']>, input: Values, files: CallFiles): Promise<void> {
    const ref = input[upload.param] as FileRef | undefined;
    if (!ref || typeof ref !== 'object' || typeof ref.fileId !== 'string') throw new Error(`"${upload.param}" needs a file from an earlier step.`);
    const stat = await store.stat(files.scope, ref.fileId);
    const bytes = new Uint8Array(await new Response(await store.open(files.scope, ref.fileId)).arrayBuffer());
    for (const k of Object.keys(request.headers)) if (k.toLowerCase() === 'content-type') delete request.headers[k];
    if (upload.as === 'raw') { request.body = bytes; request.headers['content-type'] = stat.mime; return; }
    const form = new FormData();
    form.append(upload.field ?? 'file', new Blob([bytes], { type: stat.mime }), stat.name);
    request.body = form;
  }

  private async credsOf(rec: ConnectionRecord, def: ServiceDefinition): Promise<Credentials> {
    try { return def.auth.kind === 'oauth2' ? await this.d.oauth.fresh(rec) : await this.d.store.credentials(rec.id); } catch (e) {
      if (e instanceof NeedsReconnect) throw new ConnectionProblem('reconnect', `${rec.name} needs to be connected again: ${e.message} Open Apps to connect it.`);
      throw e;
    }
  }

  // A request built elsewhere (the agent's request tool), signed with the connection's login here and sent through the same limiter, retry and scrub; only addresses under the service's base URL are signed.
  async signRequest(connectionId: string, req: { method: string; url: string; body?: string }, signal?: AbortSignal): Promise<Answer> {
    const { rec, def } = this.resolve(connectionId);
    if ((def.transport ?? 'http') !== 'http' || def.auth.kind === 'none') throw new ConnectionProblem('input', `${def.name} has no web login ERZA can sign a request with.`);
    const base = new URL(baseOf(def.baseUrl, rec.settings));
    let url: URL;
    try { url = new URL(req.url); } catch { throw new ConnectionProblem('input', 'The address is not a valid URL.'); }
    const root = base.pathname.replace(/\/?$/, '/');
    if (url.protocol !== base.protocol || url.host !== base.host || url.username || url.password || !(url.pathname === base.pathname || url.pathname.startsWith(root))) throw new ConnectionProblem('scope', `${rec.name} signs only addresses under ${base.origin}${base.pathname}.`);
    const method = req.method.toUpperCase();
    const headers: Record<string, string> = req.body === undefined ? {} : { 'content-type': /^\s*[[{]/.test(req.body) ? 'application/json' : 'text/plain; charset=utf-8' };
    return this.send(rec, def, { method, url: url.toString(), headers, body: req.body }, signal, undefined, { risky: method === 'GET' || method === 'HEAD' ? undefined : method === 'DELETE' ? 'delete' : 'send' });
  }

  // A code trigger's page of items and next cursor; 'gone' means start over quietly.
  pollCode(rec: ConnectionRecord, def: ServiceDefinition, trigger: string, cursor: string | undefined): Promise<{ items: unknown[]; next?: string } | 'gone'> {
    return this.code.poll(rec, def, trigger, cursor);
  }

  async poll(rec: ConnectionRecord, def: ServiceDefinition, t: Extract<ServiceTrigger, { kind: 'polling' }>, cursor: string | undefined, more?: Record<string, string>): Promise<{ status: number; ok: boolean; body: unknown }> {
    if (def.transport === 'postgres' || def.transport === 'mysql') {
      const creds = await this.d.store.credentials(rec.id);
      try { return { status: 200, ok: true, body: { rows: (await (def.transport === 'mysql' ? watchMy : watchPg)(this.d.config, rec.settings, creds, t.watch ?? { table: 'watch_table', column: 'watch_column' }, cursor)).rows } }; } catch (e) { throw new Error(new Scrub(secretsOf(creds, def)).text(e instanceof Error ? e.message : String(e))); }
    }
    const query = { ...(t.request.query as Values | undefined), ...(t.cursor && cursor ? { [t.cursor.param]: cursor } : {}), ...more };
    return this.send(rec, def, buildRequest(def.baseUrl, { method: t.request.method ?? 'GET', path: t.request.path, query, ...(t.request.headers ? { headers: t.request.headers } : {}), ...(t.request.body === undefined ? {} : { body: t.request.body }) }, {}, rec.settings));
  }

  async send(rec: ConnectionRecord, def: ServiceDefinition, request: SendRequest, signal?: AbortSignal, download?: Download, meta: SendMeta = {}): Promise<Answer> {
    let creds = await this.credsOf(rec, def);
    const base = baseOf(def.baseUrl, rec.settings);
    const release = def.limits ? await this.acquire(rec, def, meta.bucket ?? 'default', signal) : null;
    try {
      let refreshed = false;
      for (let attempt = 0; ; attempt++) {
        let res: Awaited<ReturnType<ServiceCalls['once']>>;
        try {
          res = await this.once(def, creds, request, base, rec.settings, signal, download);
          if (res.status === 401 && def.auth.kind === 'oauth2' && !refreshed) {
            refreshed = true;
            try { creds = await this.d.oauth.refresh(rec, creds); } catch (e) { if (e instanceof NeedsReconnect) throw new ConnectionProblem('reconnect', `${rec.name} needs to be connected again: ${e.message} Open Apps to connect it.`); throw e; }
            res = await this.once(def, creds, request, base, rec.settings, signal, download);
          }
        } catch (e) {
          if (!(e instanceof Unreachable) || signal?.aborted) throw e;
          const again = this.retry(def, request.method, meta, attempt, 'network', () => undefined);
          if (!again.retry) throw e;
          await pause(again.waitMs, signal);
          continue;
        }
        const again = res.ok ? { retry: false as const } : this.retry(def, request.method, meta, attempt, res.status, res.header);
        if (!again.retry && 'tooLongMs' in again && again.tooLongMs) throw new Error(`${def.name} asked to wait ${Math.ceil(again.tooLongMs / 1000)} s before trying again, longer than the ${Math.ceil(this.d.config.connectionRetryMaxWaitMs / 1000)} s ERZA waits.`);
        if (!again.retry) {
          const scrub = new Scrub(secretsOf(creds, def));
          const named = meta.headers ?? [];
          const headers = named.length ? Object.fromEntries(named.flatMap((h) => { const v = res.header(h); return v === undefined ? [] : [[h, scrub.text(v)]]; })) : undefined;
          return { status: res.status, ok: res.ok, body: scrub.deep(res.body), ...(headers ? { headers } : {}) };
        }
        await pause(again.waitMs, signal);
      }
    } finally { release?.(); }
  }

  private retry(def: ServiceDefinition, method: string, meta: SendMeta, attempt: number, status: number | 'network', header: (n: string) => string | undefined) {
    const c = this.d.config;
    return retryDecision({ status, method, risky: meta.risky ?? null, idempotent: meta.idempotent ?? false, attempt, headers: header, retry: def.limits?.retry ?? DEFAULT_RETRY, now: Date.now(), cfg: { queueMax: c.connectionLimiterQueue, waitMaxMs: c.connectionLimiterWaitMs, retryMax: c.connectionRetryMax, retryBaseMs: c.connectionRetryBaseMs, retryMaxWaitMs: c.connectionRetryMaxWaitMs } });
  }

  private async acquire(rec: ConnectionRecord, def: ServiceDefinition, bucket: string, signal?: AbortSignal): Promise<() => void> {
    try { return await this.limiter.acquire(rec.id, def.limits!, bucket, signal); } catch (e) {
      const reason = e instanceof LimitRefused ? e.reason : 'error';
      if (reason !== 'aborted') this.d.audit?.({ actor: 'app', area: 'connections', action: 'connector.limit-refused', detail: `${rec.id} ${def.id} bucket ${bucket}: ${reason}`, outcome: 'denied' });
      throw new Error(`${def.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async once(def: ServiceDefinition, creds: Credentials, request: SendRequest, base: string, settings: Record<string, string>, outer?: AbortSignal, download?: Download): Promise<{ status: number; ok: boolean; body: unknown; header: (name: string) => string | undefined }> {
    const headers = { ...request.headers };
    let url = request.url;
    const a = def.auth;
    const missing = (what: string) => new ConnectionProblem('reconnect', `The ${what} for ${def.name} is not in the vault. Open Apps and connect it again.`);
    if (a.kind === 'oauth2') headers.authorization = `Bearer ${creds.access ?? ''}`;
    else if (a.kind === 'bearer') { if (!creds.token) throw missing('token'); headers.authorization = `Bearer ${creds.token}`; }
    else if (a.kind === 'basic') { if (!creds.username || creds.password === undefined) throw missing('login'); if (a.query) { const u = new URL(url); u.searchParams.set(a.query.user, creds.username); u.searchParams.set(a.query.pass, creds.password); url = u.toString(); } else headers.authorization = `Basic ${Buffer.from(`${creds.username}:${creds.password}`).toString('base64')}`; }
    else if (a.kind === 'api_key') {
      if (!creds.key) throw missing('key');
      if (a.in === 'header') headers[a.name] = `${a.prefix ?? ''}${creds.key}`;
      else if (a.in === 'path') url = `${base}/${a.prefix ?? ''}${encodeURIComponent(creds.key).replaceAll('%3A', ':')}${url.slice(base.length).replace(/^\/(?=\?|$)/, '')}`;
      else { const u = new URL(url); u.searchParams.set(a.name, creds.key); url = u.toString(); }
      if (a.alsoBearer) headers.authorization = `Bearer ${creds.key}`;
    }
    else if (a.kind === 'aws_sigv4') {
      if (!creds.username || !creds.password) throw missing('access key');
      if (request.body instanceof FormData) throw new Error(`${def.name} signs each request, and a multipart form cannot be signed.`);
      Object.assign(headers, signV4({ accessKey: creds.username, secretKey: creds.password, region: settings.region ?? '', service: a.service, now: new Date() }, { method: request.method, url, headers, body: request.body }));
    }
    const scrub = new Scrub(secretsOf(creds, def));
    const signal = outer ? AbortSignal.any([outer, AbortSignal.timeout(this.d.config.connectionTimeoutMs)]) : AbortSignal.timeout(this.d.config.connectionTimeoutMs);
    try {
      const res = await this.fetchFn(url, { method: request.method, headers, ...(request.body === undefined ? {} : { body: request.body }), redirect: 'manual', signal });
      const header = (name: string) => res.headers.get(name) ?? undefined;
      if (download && res.ok) return { status: res.status, ok: true, body: await download(res), header };
      const raw = await readTruncated(res.body, this.d.config.connectionResponseChars, this.d.config.connectionTimeoutMs);
      let body: unknown = raw;
      const type = res.headers.get('content-type') ?? '';
      if (type.includes('json')) { try { body = JSON.parse(raw); } catch { /* kept as text */ } }
      else if (type.includes('xml')) { try { body = parseXml(raw); } catch { /* kept as text */ } }
      return { status: res.status, ok: res.ok, body, header };
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string } }).cause;
      if (signal.aborted && !outer?.aborted) throw new Unreachable(`${def.name} did not answer within ${this.d.config.connectionTimeoutMs} ms.`);
      if (cause) throw new Unreachable(scrub.text(`Could not reach ${new URL(url).host}: ${cause.code ?? cause.message ?? 'no answer'}.`));
      throw new Error(scrub.text(e instanceof Error ? e.message : String(e)));
    }
  }

  async test(connectionId: string): Promise<{ ok: boolean; status: number | null; message: string }> {
    const { rec, def } = this.resolve(connectionId);
    if (!def.check) return { ok: true, status: null, message: 'This service has no check call; the saved credentials are not tested.' };
    const res = await this.send(rec, def, buildRequest(def.baseUrl, { method: 'GET', path: def.check.path }, {}, rec.settings));
    return { ok: res.ok, status: res.status, message: res.ok ? `${def.name} accepted the credentials.` : `${def.name} answered ${res.status}; check the key or reconnect.` };
  }
}

// Response headers an action names are copied into output._headers.
function withHeaders(output: unknown, headers: Record<string, string> | undefined): unknown {
  if (!headers) return output;
  if (output === null || output === undefined || output === '') return { _headers: headers };
  return output && typeof output === 'object' && !Array.isArray(output) ? { ...output, _headers: headers } : { value: output, _headers: headers };
}
