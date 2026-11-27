import { isIP } from 'node:net';
import path from 'node:path';
import { LINK_LOCAL_RANGES, type NetworkEntry } from '../../shared/net-guard/index.ts';
import type { McpLaunch } from '../sessions/index.ts';

export interface PolicyPaths { read: string[]; write: string[]; deny: string[]; privateNetwork: boolean }
export interface PolicyInput extends PolicyPaths { root: string; dataDir: string; files?: string[]; mcpServers?: McpLaunch[] }

// Address ranges of a local network and a carrier: protocol constants, not settings. Link-local (cloud metadata) is denied apart, always.
const PRIVATE_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', 'fc00::/7'];

const slash = (p: string) => p.replace(/\\/g, '/');
const same = (a: string, b: string) => slash(a).toLowerCase() === slash(b).toLowerCase();
const unique = (items: string[]) => items.filter((p, i) => items.findIndex((q) => same(p, q)) === i);

const within = (p: string, dir: string) => { const rel = path.relative(slash(dir).toLowerCase(), slash(p).toLowerCase()); return !rel.startsWith('..') && !path.isAbsolute(rel); };

// Other registered projects a session must not read; one nested with its own folder is the same tree of work.
export const otherProjectPaths = (root: string, others: string[]): string[] => others.filter((o) => !within(o, root) && !within(root, o));

// What a sandboxed agent may never read, for every backend: ERZA's data folder and .env, the person's sign-ins and keys, and
// what they added. A sign-in inside a folder the runtime is given to write (its own settings) stays readable to it.
export function sandboxDenyPaths(input: { dataDir: string; appRoot: string; secrets: string[]; extra: string[]; runtimeOwn?: string[] }): string[] {
  const own = (p: string) => (input.runtimeOwn ?? []).some((dir) => within(p, dir));
  return unique([input.dataDir, path.join(input.appRoot, '.env'), ...input.secrets.filter((p) => !own(p)), ...input.extra]);
}

// The folders a stdio MCP server starts from, so the runtime can launch what ERZA handed it.
export function mcpReadPaths(servers: McpLaunch[] = []): string[] {
  return servers.flatMap((s) => (s.transport === 'stdio' ? [s.command, ...s.args].filter((a) => path.isAbsolute(a)).map((a) => path.dirname(a)) : []));
}

export function mxcFilesystem(input: PolicyInput) {
  const write = unique([input.root, ...input.write]);
  const read = unique([...input.read, ...mcpReadPaths(input.mcpServers), ...(input.files ?? [])]).filter((p) => !write.some((w) => same(w, p)));
  const deny = unique([input.dataDir, ...input.deny]);
  return {
    readwritePaths: write,
    readonlyPaths: read,
    deniedPaths: deny,
    enumeratePaths: unique([...write, ...read].map((p) => path.parse(path.resolve(p)).root)),
  };
}

type Port = { port: number; endPort?: number };
type NetRule = { to: { cidr: string; except?: string[] }[]; ports?: Port[] };
const span = (from: number, to: number): Port => (from === to ? { port: from } : { port: from, endPort: to });

// Every port but these, as ranges: the container denies wins over allows, so an opened port is the gap in a deny.
export function portsOutside(open: number[]): Port[] {
  const out: Port[] = [];
  let from = 1;
  for (const p of [...new Set(open)].sort((a, b) => a - b)) { if (p > from) out.push(span(from, p - 1)); from = p + 1; }
  if (from <= 65535) out.push(span(from, 65535));
  return out;
}

// open: the project's private addresses, carved out of the private deny; reserved ports stay shut on them.
// proxyOnly: nothing else leaves the container directly; this computer stays reachable, ERZA's proxy included.
export function mxcNetwork(privateNetwork: boolean, open: NetworkEntry[] = [], reserved: number[] = [], proxyOnly = false) {
  const byCidr = new Map<string, NetworkEntry[]>();
  for (const e of open) byCidr.set(e.cidr, [...(byCidr.get(e.cidr) ?? []), e]);
  const deny: NetRule[] = [{ to: LINK_LOCAL_RANGES.map((cidr) => ({ cidr })) }];
  if (!privateNetwork) {
    deny.push({ to: PRIVATE_RANGES.map((cidr) => { const except = [...byCidr].filter(([, es]) => es[0]!.range === cidr).map(([c]) => c); return except.length ? { cidr, except } : { cidr }; }) });
    for (const [cidr, es] of byCidr) if (es.every((e) => e.port !== undefined)) deny.push({ to: [{ cidr }], ports: portsOutside(es.map((e) => e.port!)) });
  }
  if (byCidr.size && reserved.length) deny.push({ to: [...byCidr.keys()].map((cidr) => ({ cidr })), ports: reserved.map((port) => ({ port })) });
  const allow: NetRule[] = privateNetwork ? [{ to: PRIVATE_RANGES.map((cidr) => ({ cidr })) }] : [...byCidr].map(([cidr, es]) => ({ to: [{ cidr }], ...(es.every((e) => e.port !== undefined) ? { ports: es.map((e) => ({ port: e.port! })) } : {}) }));
  return {
    egress: proxyOnly ? { default: 'deny' as const, ...(allow.length ? { allow } : {}), deny } : { default: 'allow' as const, deny },
    ingress: { default: 'deny' as const, hostLoopback: 'allow' as const },
  };
}

type Access = 'read' | 'write' | 'deny';

// A Codex permission profile: the whole disk readable except what sandboxDenyPaths lists, the project as the mode allows.
// domains: the project's network policy, written as Codex's own allow and deny rules (x.com covers its subdomains in ERZA's rules).
export function codexProfile(input: { mode: string; deny: string[]; network: boolean; write?: string[]; domains?: { allow: string[] | null; deny: string[] } }): Record<string, unknown> {
  const writes = input.mode !== 'read-only';
  const filesystem: Record<string, Access | Record<string, Access>> = {
    ':root': 'read',
    ':workspace_roots': { '.': writes ? 'write' : 'read' },
    ...(writes ? { ':tmpdir': 'write' as const, ...Object.fromEntries(unique(input.write ?? []).map((p) => [slash(p), 'write' as const])) } : {}),
    ...Object.fromEntries(unique(input.deny).map((p) => [slash(p), 'deny' as const])),
  };
  const rule = (h: string) => (h.startsWith('*.') || isIP(h) ? [h] : [h, `*.${h}`]);
  const domains = input.domains ? Object.fromEntries([...(input.domains.allow ?? []).flatMap(rule).map((h) => [h, 'allow']), ...input.domains.deny.flatMap(rule).map((h) => [h, 'deny'])]) : null;
  return { default_permissions: 'erza', permissions: { erza: { filesystem, ...(input.network ? { network: { enabled: true, ...(domains ? { domains, allow_upstream_proxy: true } : {}) } } : {}) } } };
}

// A linked worktree keeps its git data in the main clone, outside the project, so a commit needs it opened: only what a commit
// writes is writable; config and hooks stay read-only, because git outside the sandbox would run what they name.
// Of the refs only the session's own branch folder (and its reflog) opens, and every other branch file in it is denied,
// so the session cannot move another branch. shortcut: a branch kept only in packed-refs has no file to deny; pack none.
// The kit's agent-harness folder holds claim/lock data only, nothing that is run.
export function linkedGitPaths(root: string, read: (file: string) => string | null, list: (dir: string) => string[] = () => []): { read: string[]; write: string[]; deny: string[] } {
  const none = { read: [], write: [], deny: [] };
  const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(read(path.join(root, '.git')) ?? '')?.[1];
  if (!pointer) return none;
  const admin = path.resolve(root, pointer);
  const common = path.resolve(admin, (read(path.join(admin, 'commondir')) ?? '.').trim() || '.');
  if (within(admin, root) && within(common, root)) return none;
  const branch = /^ref:\s*refs\/heads\/(\S+)\s*$/m.exec(read(path.join(admin, 'HEAD')) ?? '')?.[1];
  const trees = branch ? [path.join(common, 'refs', 'heads'), path.join(common, 'logs', 'refs', 'heads')] : [];
  const own = branch ? trees.map((t) => path.join(t, ...branch.split('/'))) : [];
  const folders = own.map((f) => path.dirname(f));
  const deny = folders.flatMap((dir) => list(dir)).filter((f) => !own.some((o) => same(f, o) || same(f, `${o}.lock`)));
  return { read: [common], write: unique([admin, path.join(common, 'objects'), ...folders, path.join(common, HARNESS_STATE_DIR)]), deny: unique(deny) };
}

export const HARNESS_STATE_DIR = 'agent-harness';

// A commit's automatic maintenance would pack refs in the main .git, which stays closed; it fails loudly after the commit landed.
export function withoutGitMaintenance(env: Record<string, string>): void {
  const count = Number.parseInt(env.GIT_CONFIG_COUNT ?? '0', 10);
  const start = Number.isInteger(count) && count > 0 ? count : 0;
  [['maintenance.auto', 'false'], ['gc.auto', '0']].forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${start + i}`] = key;
    env[`GIT_CONFIG_VALUE_${start + i}`] = value;
  });
  env.GIT_CONFIG_COUNT = String(start + 2);
}

// A denied project that holds this worktree's clone stays denied but for its .git, which is this project's own repository.
// shortcut: only a clone whose .git sits at the denied project's top level is opened; a deeper one stays denied.
export function openGit(others: string[], common: string | undefined, list: (dir: string) => string[]): string[] {
  return others.flatMap((o) => (common && within(common, o) ? list(o).filter((name) => !same(path.join(o, name), common)).map((name) => path.join(o, name)) : [o]));
}
