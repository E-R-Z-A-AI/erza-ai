import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpCatalogEntry, McpCatalogResponse, McpTransport } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { curatedEntries, curationFor } from './curated.ts';

const FILE = 'mcp-catalog.json';

const localSchema = z.object({
  id: z.string().min(1), name: z.string().min(1), title: z.string().catch(''), description: z.string().catch(''), version: z.string().nullable().catch(null),
  transports: z.array(z.enum(['stdio', 'http', 'sse'])).catch([]), remoteUrl: z.string().nullable().catch(null), packages: z.array(z.string()).catch([]),
  requires: z.array(z.string()).catch([]), homepage: z.string().nullable().catch(null),
});

// The official registry's server entry, read loosely: the schema is still moving and unknown parts are ignored.
const named = z.looseObject({ name: z.string() });
const registryServer = z.looseObject({
  name: z.string(), description: z.string().catch(''), title: z.string().optional().catch(undefined), version: z.string().optional().catch(undefined),
  websiteUrl: z.string().optional().catch(undefined), repository: z.looseObject({ url: z.string() }).optional().catch(undefined),
  remotes: z.array(z.looseObject({ type: z.string(), url: z.string(), headers: z.array(named).optional().catch(undefined) })).optional().catch(undefined),
  packages: z.array(z.looseObject({
    registryType: z.string().catch(''), identifier: z.string().catch(''), transport: z.looseObject({ type: z.string() }).optional().catch(undefined),
    environmentVariables: z.array(named).optional().catch(undefined),
  })).optional().catch(undefined),
});
const registryPage = z.looseObject({ servers: z.array(z.unknown()), metadata: z.looseObject({ nextCursor: z.string().optional() }).optional() });

const transportOf = (type: string): McpTransport => (type === 'sse' ? 'sse' : type === 'stdio' ? 'stdio' : 'http');
const httpUrl = (value: unknown): string | null => (typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null);

export function fromRegistry(raw: unknown): McpCatalogEntry | null {
  const parsed = registryServer.safeParse((raw as { server?: unknown })?.server ?? raw);
  if (!parsed.success) return null;
  const s = parsed.data;
  const remotes = s.remotes ?? [];
  const packages = s.packages ?? [];
  return {
    id: `registry:${s.name}`, name: s.name, title: s.title || s.name.split('/').at(-1) || s.name, description: s.description, version: s.version ?? null, source: 'registry',
    transports: [...new Set([...remotes.map((r) => transportOf(r.type)), ...packages.map((p) => transportOf(p.transport?.type ?? 'stdio'))])],
    remoteUrl: httpUrl(remotes[0]?.url), packages: packages.filter((p) => p.identifier).map((p) => `${p.registryType}: ${p.identifier}`),
    requires: [...new Set([...remotes.flatMap((r) => (r.headers ?? []).map((h) => h.name)), ...packages.flatMap((p) => (p.environmentVariables ?? []).map((v) => v.name))])],
    homepage: httpUrl(s.websiteUrl) ?? httpUrl(s.repository?.url),
  };
}

// Server definitions: what could be connected. Nothing here is installed, started or trusted by being listed.
export class McpCatalog {
  private readonly config: Config;
  private readonly store: Store;
  private local: McpCatalogEntry[];

  constructor(config: Config, store: Store) {
    this.config = config;
    this.store = store;
    let raw: unknown = null;
    try { raw = store.readJson<unknown>(FILE, null); } catch { store.quarantine(FILE); }
    const entries = Array.isArray((raw as { entries?: unknown } | null)?.entries) ? (raw as { entries: unknown[] }).entries : [];
    this.local = entries.flatMap((e) => { const r = localSchema.safeParse(e); return r.success ? [{ ...r.data, source: 'local' as const }] : []; });
  }

  searchLocal(q: string, offset: number, entries: McpCatalogEntry[] = this.local): McpCatalogResponse {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const matched = entries.filter((e) => { const hay = `${e.name}\n${e.title}\n${e.description}`.toLowerCase(); return terms.every((t) => hay.includes(t)); }).map((e) => (e.curation ? e : { ...e, curation: curationFor(e.remoteUrl) }));
    const end = offset + this.config.pageSize;
    return { entries: matched.slice(offset, end), total: matched.length, next: end < matched.length ? String(end) : null, error: null };
  }

  searchCurated(q: string, offset: number): McpCatalogResponse { return this.searchLocal(q, offset, curatedEntries); }

  async searchRegistry(q: string, cursor: string | undefined): Promise<McpCatalogResponse> {
    const url = new URL('/v0/servers', this.config.mcpRegistryUrl);
    url.searchParams.set('limit', String(this.config.pageSize));
    if (q.trim()) url.searchParams.set('search', q.trim());
    if (cursor) url.searchParams.set('cursor', cursor);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(this.config.probeTimeoutMs), headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`the registry answered ${response.status}`);
      const page = registryPage.parse(await response.json());
      const byName = new Map<string, McpCatalogEntry>();
      for (const raw of page.servers) { const entry = fromRegistry(raw); if (entry) byName.set(entry.name, { ...entry, curation: curationFor(entry.remoteUrl) }); }
      return { entries: [...byName.values()], total: null, next: page.metadata?.nextCursor ?? null, error: null };
    } catch (e) {
      return { entries: [], total: null, next: null, error: `The MCP registry at ${url.origin} could not be read: ${(e as Error).message}. Definitions saved here still work.` };
    }
  }

  add(input: Record<string, unknown>): McpCatalogEntry {
    const text = (v: unknown, limit: number) => (typeof v === 'string' ? v.trim().slice(0, limit) : '');
    const name = text(input.name, this.config.projectNameChars);
    if (!name) throw new HttpError('Give the server definition a name.');
    if (this.local.length >= this.config.mcpCatalogLimit) throw new HttpError(`The local catalog holds at most ${this.config.mcpCatalogLimit} definitions.`);
    const remoteUrl = text(input.remoteUrl, 2_000) || null;
    if (remoteUrl && !httpUrl(remoteUrl)) throw new HttpError('The server address must start with https:// or http://.');
    const homepage = text(input.homepage, 2_000) || null;
    if (homepage && !httpUrl(homepage)) throw new HttpError('The homepage must start with https:// or http://.');
    const entry: McpCatalogEntry = {
      id: `local:${randomUUID()}`, name, title: text(input.title, this.config.projectNameChars) || name, description: text(input.description, this.config.projectFieldChars),
      version: null, source: 'local', transports: remoteUrl ? ['http'] : [], remoteUrl, packages: [], requires: [], homepage,
    };
    this.local.push(entry);
    this.save();
    return entry;
  }

  remove(id: string): void {
    if (!this.local.some((e) => e.id === id)) throw new HttpError('No such saved definition.', 404);
    this.local = this.local.filter((e) => e.id !== id);
    this.save();
  }

  private save(): void { this.store.writeJson(FILE, { entries: this.local }); }
}
