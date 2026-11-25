import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { McpConnection, McpHealth, McpProjectTools, McpTransport } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { readText } from '../../shared/paths.ts';
import { isLocal } from '../../shared/place.ts';
import { runProcess } from '../../shared/process.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { PERSONAL_SCOPE, type SecretVault } from '../access/index.ts';
import { MCP_BRIDGE_ROUTE } from './bridge-route.ts';
import { McpPolicy, type ToolPrint } from './policy.ts';
import { probe } from './probe.ts';
import { openToolSession, type McpToolRef, type McpToolSession } from './tool-session.ts';

// What a runtime needs to start or reach a server. Holds real environment and header values: it stays in the bridge.
export type McpSpec = (
  | { name: string; transport: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { name: string; transport: 'http' | 'sse'; url: string; headers: Record<string, string> }
) & { toolRules?: Record<string, 'allow' | 'deny'>; alwaysLoad?: boolean; upstream?: 'local' | 'remote'; viaBridge?: string };

export interface McpProject { id: string; path: string; enabledMcp?: string[] }
// A remote connection's own sign-in, when ERZA holds one.
export interface McpAuth { signedIn(id: string): boolean; headers(id: string, url: string): Promise<Record<string, string>> }
type McpOrigin = 'claude' | 'codex' | 'repository' | 'app' | 'builtin';
const ORIGIN: Record<McpOrigin, string> = { claude: 'Claude Code', codex: 'Codex', repository: 'This repository', app: 'Added here', builtin: 'ERZA tools (built in)' };
interface Found { id: string; origins: McpOrigin[]; spec: McpSpec; projectId: string | null }
interface AppFile { connections: { id: string; name: string; transport: 'http' | 'sse'; url: string }[]; trusted: string[] }

const FILE = 'mcp-connections.json';
const SECRETS = 'mcp-secrets.json';
const PRINTS = 'mcp-prints.json';
const UNTESTED: McpHealth = { state: 'untested', checkedAt: null, durationMs: null, error: null, server: null, tools: [] };
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const SECRET_FLAG = /(key|token|secret|password|passwd|auth|credential)/i;

type Loose = Record<string, unknown>;
const record = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const strings = (v: unknown): Record<string, string> => Object.fromEntries(Object.entries(record(v)).filter((e): e is [string, string] => typeof e[1] === 'string'));

// One server entry in the shape Claude Code and .mcp.json share; anything else is not a server.
export function fromClaudeShape(name: string, raw: unknown): McpSpec | null {
  const s = record(raw);
  if (typeof s.command === 'string' && s.command) {
    return { name, transport: 'stdio', command: s.command, args: Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === 'string') : [], env: strings(s.env) };
  }
  if (typeof s.url === 'string' && /^https?:\/\//i.test(s.url)) return { name, transport: s.type === 'sse' ? 'sse' : 'http', url: s.url, headers: strings(s.headers) };
  return null;
}

function fromCodexShape(raw: unknown): McpSpec | null {
  const s = record(raw);
  const t = record(s.transport);
  if (typeof s.name !== 'string' || s.enabled === false) return null;
  if (t.type === 'stdio' && typeof t.command === 'string') {
    const passed = Array.isArray(t.env_vars) ? t.env_vars.filter((v): v is string => typeof v === 'string' && process.env[v] !== undefined).map((v) => [v, process.env[v]!]) : [];
    return { name: s.name, transport: 'stdio', command: t.command, args: Array.isArray(t.args) ? t.args.filter((a): a is string => typeof a === 'string') : [], env: { ...Object.fromEntries(passed), ...strings(t.env) } };
  }
  if (typeof t.url === 'string' && /^https?:\/\//i.test(t.url)) {
    const bearer = typeof t.bearer_token_env_var === 'string' ? process.env[t.bearer_token_env_var] : undefined;
    return { name: s.name, transport: 'http', url: t.url, headers: { ...strings(t.http_headers), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) } };
  }
  return null;
}

// Shown to the person: which program or address, never a value that could be a credential.
export function displayTarget(spec: McpSpec): string {
  if (spec.transport !== 'stdio') {
    try { const u = new URL(spec.url); return `${u.origin}${u.pathname}`; } catch { return 'invalid address'; }
  }
  const args = spec.args.map((arg, i) => {
    const eq = /^(--?[^=]+)=(.*)$/.exec(arg);
    if (eq && SECRET_FLAG.test(eq[1])) return `${eq[1]}=•••`;
    if (i > 0 && /^--?[^=]+$/.test(spec.args[i - 1]) && SECRET_FLAG.test(spec.args[i - 1]) && !/^--?/.test(arg)) return '•••';
    // Any scheme can carry a login before '@' (postgresql://user:pass@host), not only web addresses.
    return /[a-z][a-z0-9+.-]*:\/\/[^/\s]*@|[?&][^=]*=/i.test(arg) ? arg.replace(/(:\/\/)[^/@\s]*@/g, '$1•••@').replace(/\?.*$/, '?•••') : arg;
  });
  return [path.basename(spec.command), ...args].join(' ');
}

const signature = (spec: McpSpec) => (spec.transport === 'stdio' ? [spec.name, spec.command, ...spec.args] : [spec.name, spec.transport, spec.url]).join('\n');
const idOf = (parts: string[]) => createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);

// MCP connections where they are already configured (Claude Code, Codex, a repository's .mcp.json) plus remote
// ones added here. The bridge accepts no new command to run over HTTP: a local server enters through those files.
export class McpConnections {
  private readonly config: Config;
  private readonly store: Store;
  private readonly projects: () => McpProject[];
  private readonly codexExecutable: () => string | null;
  // ERZA's own server: trusted because it ships with the app, and told the project when a session gets it.
  private readonly builtin: ((projectId: string | null) => McpSpec) | null;
  private readonly auth: McpAuth | null;
  private readonly health = new Map<string, McpHealth>();
  // The tool list from the last successful discovery, kept across restarts; absent when the last one failed.
  private readonly prints: Map<string, ToolPrint>;
  // Discovered since the bridge started: only these count as current for a pinned list.
  private readonly checked = new Set<string>();
  readonly policy: McpPolicy;
  private file: AppFile;
  private cache: { found: Found[]; errors: string[]; at: number } | null = null;
  private readonly vault: SecretVault | null;
  private readonly fetchFn: typeof fetch;

  // vault: header values encrypted for this user where it is available (Windows); elsewhere the owner-only file.
  constructor(config: Config, store: Store, projects: () => McpProject[], codexExecutable: () => string | null, builtin: ((projectId: string | null) => McpSpec) | null = null, auth: McpAuth | null = null, vault: SecretVault | null, fetchFn: typeof fetch) {
    this.fetchFn = fetchFn;
    this.auth = auth;
    this.vault = vault;
    this.config = config;
    this.store = store;
    this.projects = projects;
    this.codexExecutable = codexExecutable;
    this.builtin = builtin;
    this.policy = new McpPolicy(store, config.mcpToolLimit);
    let raw: Loose = {};
    try { raw = record(store.readJson<unknown>(FILE, {})); } catch { store.quarantine(FILE); }
    const connections = (Array.isArray(raw.connections) ? raw.connections : []).map(record)
      .filter((c) => typeof c.id === 'string' && typeof c.name === 'string' && typeof c.url === 'string')
      .map((c) => ({ id: c.id as string, name: c.name as string, transport: c.transport === 'sse' ? 'sse' as const : 'http' as const, url: c.url as string }));
    this.file = { connections, trusted: Array.isArray(raw.trusted) ? raw.trusted.filter((t): t is string => typeof t === 'string') : [] };
    let saved: Loose = {};
    try { saved = record(store.readJson<unknown>(PRINTS, {})); } catch { store.quarantine(PRINTS); }
    this.prints = new Map(Object.entries(saved).flatMap(([id, p]) => {
      const print = record(p);
      return typeof print.hash === 'string' ? [[id, { hash: print.hash, tools: record(print.tools) as ToolPrint['tools'] }] as const] : [];
    }));
  }

  async list(rescan = false): Promise<{ connections: McpConnection[]; errors: string[] }> {
    const { found, errors } = await this.discover(rescan);
    return { connections: found.map((f) => this.describe(f)), errors };
  }

  async get(id: string): Promise<McpConnection> { return this.describe(await this.found(id)); }

  // ERZA's own tools start out on for a project with their reading tools allowed; the id is returned the first time only.
  seedBuiltin(projectId: string, allow: string[]): string | null {
    if (!this.builtin) return null;
    const id = idOf(['builtin', this.builtin(null).name]);
    return this.policy.seed(projectId, id, allow) ? id : null;
  }

  toolDenied(projectId: string, tool: string): boolean {
    return this.builtin !== null && this.policy.rules(projectId, idOf(['builtin', this.builtin(null).name]))[tool] === 'deny';
  }

  // The launch details of the given connections, for a session, with the project's tool rules. Untrusted repository
  // servers, servers whose tools changed since the person approved them, and pinned servers whose tools cannot be
  // checked now are never included; unchecked says why for the last.
  async specs(ids: string[], projectId?: string): Promise<{ specs: { id: string; spec: McpSpec }[]; unchecked: string[] }> {
    const { found } = await this.discover();
    const results = await Promise.all(ids.map(async (id): Promise<{ id: string; spec: McpSpec } | string | null> => {
      const f = found.find((x) => x.id === id);
      if (!f || this.needsTrust(f)) return null;
      // The built-in server ships with the app, so its tool list moves only with an upgrade.
      const builtin = this.builtin !== null && f.origins.includes('builtin');
      const spec = builtin && this.builtin ? this.builtin(projectId ?? null) : await this.signed(id, f.spec);
      if (!projectId) return { id, spec };
      const owner = this.projects().find((p) => p.id === projectId);
      if (!builtin && owner?.enabledMcp && !owner.enabledMcp.includes(id)) return null;
      if (!builtin) {
        if (this.tools(projectId, id).pin.approvedAt !== null && !this.checked.has(id) && !(await this.check(id, spec))) {
          return `${f.spec.name} was left out: its tools could not be checked against the list you approved (${this.health.get(id)?.error ?? 'no answer'}).`;
        }
        if (this.tools(projectId, id).pin.state === 'changed') return null;
      }
      const toolRules = this.policy.rules(projectId, id);
      return { id, spec: Object.keys(toolRules).length ? { ...spec, toolRules } : spec };
    }));
    return {
      specs: results.filter((r): r is { id: string; spec: McpSpec } => r !== null && typeof r === 'object'),
      unchecked: results.filter((r): r is string => typeof r === 'string'),
    };
  }

  // Connects to the servers the allow-list names, with the same trust and pin checks a session gets; a refused one is an error, never skipped.
  async openTools(refs: McpToolRef[], projectId: string | null): Promise<McpToolSession> {
    const ids = [...new Set(refs.map((r) => r.connectionId))];
    const { specs, unchecked } = await this.specs(ids, projectId ?? undefined);
    const missing = ids.find((id) => !specs.some((s) => s.id === id));
    if (missing) throw new Error(unchecked[0] ?? `The MCP connection ${missing} is not available here: it is gone, untrusted, not switched on for this project, or its tools changed since you approved them.`);
    const sources = specs.map(({ id, spec }) => ({ id, spec, rules: spec.toolRules ?? {} }));
    return openToolSession(sources, refs, { clientName: this.config.mcpClientName, callTimeoutMs: this.config.mcpToolCallTimeoutMs, connectTimeoutMs: this.config.mcpTestTimeoutMs, resultChars: this.config.mcpToolResultChars, fetchFn: this.fetchFn });
  }

  tools(projectId: string, id: string): McpProjectTools { return this.policy.status(projectId, id, this.prints.get(id) ?? null); }

  // Pins the tool list of the last successful test. Returns null when there is none to pin.
  approve(projectId: string, id: string): { again: boolean } | null {
    const print = this.prints.get(id);
    return print ? { again: this.policy.pin(projectId, id, print) } : null;
  }

  async test(id: string): Promise<McpConnection> {
    const f = await this.found(id);
    if (this.needsTrust(f)) throw new HttpError('This server is defined by the repository, not by you. Review it and trust it before it is started.', 409);
    await this.check(id, await this.signed(id, f.spec));
    return this.describe(f);
  }

  // The address a remote connection signs in at; a local server has no sign-in of ERZA's.
  async remote(id: string): Promise<{ name: string; url: string }> {
    const f = await this.found(id);
    if (f.spec.transport === 'stdio') throw new HttpError('Only a remote connection signs in here; a local server takes its credentials from its own configuration.', 409);
    if (this.needsTrust(f)) throw new HttpError('This server is defined by the repository, not by you. Review it and trust it before signing in.', 409);
    return { name: f.spec.name, url: f.spec.url };
  }

  forget(id: string): void { this.health.delete(id); }

  // What a session is given for a remote server: the bridge's own address. The sign-in and stored headers never leave the bridge.
  forSession(id: string, spec: McpSpec): McpSpec {
    if (spec.transport === 'stdio') return spec;
    const { headers: _headers, ...rest } = spec;
    const host = this.config.host === '::1' ? '[::1]' : '127.0.0.1';
    return { ...rest, transport: 'http', url: `http://${host}:${this.config.port}${MCP_BRIDGE_ROUTE}/${encodeURIComponent(id)}`, headers: {}, viaBridge: id, upstream: isLocal(spec.url) ? 'local' : 'remote' };
  }

  private async signed(id: string, spec: McpSpec): Promise<McpSpec> {
    if (spec.transport === 'stdio' || !this.auth) return spec;
    const extra = await this.auth.headers(id, spec.url);
    return Object.keys(extra).length ? { ...spec, headers: { ...spec.headers, ...extra } } : spec;
  }

  // Returns whether the tool list was read.
  private async check(id: string, spec: McpSpec): Promise<boolean> {
    const { fingerprint, ...health } = await probe(spec, { timeoutMs: this.config.mcpTestTimeoutMs, toolLimit: this.config.mcpToolLimit, textChars: this.config.eventSummaryChars, clientName: this.config.mcpClientName, fetchFn: this.fetchFn });
    this.health.set(id, health);
    if (fingerprint) { this.prints.set(id, fingerprint); this.checked.add(id); } else { this.prints.delete(id); this.checked.delete(id); }
    this.savePrints();
    return fingerprint !== undefined;
  }

  async trust(id: string): Promise<McpConnection> {
    const f = await this.found(id);
    if (!this.file.trusted.includes(id)) { this.file.trusted.push(id); this.save(); }
    return this.describe(f);
  }

  // A remote server only: an address and optional headers. Header values go to a separate file and are never read back out.
  async add(input: Loose): Promise<McpConnection> {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!NAME.test(name)) throw new HttpError('Give the connection a short name: letters, digits, dot, dash or underscore.');
    let url: URL;
    try { url = new URL(String(input.url ?? '')); } catch { throw new HttpError('Enter the server address, for example https://mcp.example.com/mcp.'); }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError('The address must start with https:// or http://.');
    const headers = strings(input.headers);
    for (const key of Object.keys(headers)) if (!/^[A-Za-z0-9-]{1,64}$/.test(key)) throw new HttpError(`'${key}' is not a valid header name.`);
    const transport: McpTransport = input.transport === 'sse' ? 'sse' : 'http';
    const spec: McpSpec = { name, transport, url: url.toString(), headers };
    const id = idOf(['app', signature(spec)]);
    if (this.file.connections.some((c) => c.id === id || c.name === name)) throw new HttpError(`A connection named ${name} already exists here.`, 409);
    if (Object.keys(headers).length) await this.putHeaders(id, headers);
    this.file.connections.push({ id, name, transport, url: spec.url });
    this.save();
    this.cache = null;
    return this.describe({ id, origins: ['app'], spec, projectId: null });
  }

  remove(id: string): void {
    if (!this.file.connections.some((c) => c.id === id)) throw new HttpError('Only connections added here can be removed here. Others are removed where they are configured.', 409);
    this.file.connections = this.file.connections.filter((c) => c.id !== id);
    this.save();
    const { [id]: _gone, ...rest } = this.readSecrets();
    this.writeSecrets(rest);
    this.vault?.remove(id, PERSONAL_SCOPE);
    this.health.delete(id);
    this.prints.delete(id);
    this.checked.delete(id);
    this.savePrints();
    this.cache = null;
  }

  private async found(id: string): Promise<Found> {
    const f = (await this.discover()).found.find((x) => x.id === id);
    if (!f) throw new HttpError('No such MCP connection. It may have been removed from its configuration; rescan.', 404);
    return f;
  }

  private needsTrust(f: Found): boolean { return f.origins.includes('repository') && !this.file.trusted.includes(f.id); }

  private describe(f: Found): McpConnection {
    const keys = f.spec.transport === 'stdio' ? Object.keys(f.spec.env) : Object.keys(f.spec.headers);
    return {
      id: f.id, name: f.spec.name, ...(f.origins.includes('builtin') ? { builtin: true } : {}), origins: f.origins.map((o) => ORIGIN[o]), transport: f.spec.transport, target: displayTarget(f.spec), secretKeys: keys.sort(),
      projectId: f.projectId, needsTrust: this.needsTrust(f), removable: f.origins.includes('app'), health: this.health.get(f.id) ?? UNTESTED,
      ...(f.id in this.readSecrets() ? { secretsInClear: true } : {}),
      ...(f.spec.transport !== 'stdio' && this.auth ? { signIn: this.auth.signedIn(f.id) ? 'signed-in' as const : 'signed-out' as const } : {}),
    };
  }

  private async discover(force = false): Promise<{ found: Found[]; errors: string[] }> {
    if (!force && this.cache && Date.now() - this.cache.at < this.config.mcpDiscoveryCacheMs) return this.cache;
    const errors: string[] = [];
    const found: Found[] = [];
    const put = (origin: McpOrigin, spec: McpSpec | null, projectId: string | null = null) => {
      if (!spec) return;
      // The same server configured for two runtimes is one connection; a project's own server is always its own.
      const id = idOf(projectId ? [origin, projectId, signature(spec)] : origin === 'app' ? ['app', signature(spec)] : ['local', signature(spec)]);
      const existing = found.find((f) => f.id === id);
      if (existing) { if (!existing.origins.includes(origin)) existing.origins.push(origin); return; }
      found.push({ id, origins: [origin], spec, projectId });
    };
    const projects = this.projects();
    try {
      if (fs.existsSync(this.config.claudeConfigPath)) {
        const claude = record(JSON.parse(fs.readFileSync(this.config.claudeConfigPath, 'utf8')));
        for (const [name, raw] of Object.entries(record(claude.mcpServers))) put('claude', fromClaudeShape(name, raw));
        const perProject = Object.entries(record(claude.projects));
        for (const p of projects) {
          const key = path.resolve(p.path).toLowerCase();
          for (const [folder, settings] of perProject) {
            if (path.resolve(folder).toLowerCase() !== key) continue;
            for (const [name, raw] of Object.entries(record(record(settings).mcpServers))) put('claude', fromClaudeShape(name, raw), p.id);
          }
        }
      }
    } catch (e) { errors.push(`Claude Code configuration could not be read: ${(e as Error).message}`); }
    for (const p of projects) {
      try {
        const text = readText(p.path, path.join(p.path, '.mcp.json'), this.config.fileLimitChars);
        if (text !== null) for (const [name, raw] of Object.entries(record(record(JSON.parse(text)).mcpServers))) put('repository', fromClaudeShape(name, raw), p.id);
      } catch (e) { errors.push(`${path.join(p.path, '.mcp.json')} could not be read: ${(e as Error).message}`); }
    }
    const codex = this.config.mcpCodexDiscovery ? this.codexExecutable() : null;
    if (codex) {
      const r = await runProcess(codex, ['mcp', 'list', '--json'], { cwd: this.store.dir, timeoutMs: this.config.probeTimeoutMs, outputLimitChars: this.config.fileLimitChars });
      try {
        if (r.outcome !== 'exited' || r.exitCode !== 0) throw new Error(r.error ?? (r.stderr.trim().split(/\r?\n/).at(-1) || `exit code ${r.exitCode}`));
        const listed: unknown = JSON.parse(r.stdout);
        for (const raw of Array.isArray(listed) ? listed : []) put('codex', fromCodexShape(raw));
      } catch (e) { errors.push(`Codex's MCP servers could not be listed: ${(e as Error).message}`); }
    }
    await this.sealPlainSecrets();
    const secrets = this.readSecrets();
    for (const c of this.file.connections) found.push({ id: c.id, origins: ['app'], spec: { name: c.name, transport: c.transport, url: c.url, headers: secrets[c.id] ?? await this.sealedHeaders(c.id) }, projectId: null });
    // Keyed by name only, so moving the app folder or upgrading Node keeps it enabled where it was.
    if (this.builtin) { const spec = this.builtin(null); found.push({ id: idOf(['builtin', spec.name]), origins: ['builtin'], spec, projectId: null }); }
    found.sort((a, b) => a.spec.name.localeCompare(b.spec.name));
    this.cache = { found, errors, at: Date.now() };
    return this.cache;
  }

  private save(): void { this.store.writeJson(FILE, this.file); }

  private savePrints(): void { this.store.writeJson(PRINTS, Object.fromEntries(this.prints)); }

  private async putHeaders(id: string, headers: Record<string, string>): Promise<void> {
    if (this.vault && (await this.vault.available())) { await this.vault.put(id, JSON.stringify(headers), PERSONAL_SCOPE); return; }
    if (this.config.mcpSecretsNoVault === 'refuse') throw new HttpError('This computer has no vault to encrypt the secret, and ACC_MCP_SECRETS_NO_VAULT is refuse, so nothing was saved. Set ACC_VAULT_PASSPHRASE to encrypt secrets with a passphrase.', 409);
    if (this.config.mcpSecretsNoVault === 'ask') throw new HttpError('This computer has no vault to encrypt the secret, so nothing was saved. Choose in Settings: set ACC_VAULT_PASSPHRASE to encrypt secrets with a passphrase; set ACC_MCP_SECRETS_NO_VAULT to plain to keep them in a file only you can read; or set it to refuse to stop being asked.', 409, 'mcp-secret-no-vault');
    this.writeSecrets({ ...this.readSecrets(), [id]: headers });
  }

  // A value that cannot be decrypted leaves the connection without its headers; its test then fails and says so.
  private async sealedHeaders(id: string): Promise<Record<string, string>> {
    if (!this.vault?.has(id, PERSONAL_SCOPE)) return {};
    try { return strings(JSON.parse((await this.vault.resolve(id, PERSONAL_SCOPE)) ?? '{}')); } catch { return {}; }
  }

  // Values written in the clear before the vault held them move into it once it can.
  private async sealPlainSecrets(): Promise<void> {
    const plain = this.readSecrets();
    if (!Object.keys(plain).length || !this.vault || !(await this.vault.available())) return;
    for (const [id, headers] of Object.entries(plain)) await this.vault.put(id, JSON.stringify(headers), PERSONAL_SCOPE);
    this.writeSecrets({});
  }

  private readSecrets(): Record<string, Record<string, string>> {
    return Object.fromEntries(Object.entries(this.store.readJsonOrAside<Record<string, unknown>>(SECRETS, {}, isRecord)).map(([id, h]) => [id, strings(h)]));
  }

  private writeSecrets(value: Record<string, Record<string, string>>): void {
    this.store.writeJson(SECRETS, value);
    // Owner-only where the filesystem honours it; on Windows the profile folder's own access rules apply.
    try { fs.chmodSync(path.join(this.store.dir, SECRETS), 0o600); } catch { /* best effort */ }
  }
}
