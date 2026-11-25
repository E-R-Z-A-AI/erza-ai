import type { Config } from '../../shared/config.ts';
import type { ServiceCalls } from './calls.ts';
import type { ServiceCatalog } from './catalog.ts';
import type { ServiceDefinition, ServiceTrigger } from './definition.ts';
import { buildRequest, dig } from './mapping.ts';
import type { ConnectionStore, ConnectionRecord } from './store.ts';
import type { Deliver } from './webhook.ts';

type Poll = Extract<ServiceTrigger, { kind: 'polling' }>;

const token = (v: unknown, match: string | undefined): string | undefined => {
  if (typeof v !== 'string' && typeof v !== 'number') return undefined;
  return match ? new RegExp(match).exec(String(v))?.[1] : String(v);
};
// idPath may join several paths with +, so one changed file or event counts again when it changes.
// "a+b" joins values (one changed item counts again); "a|b" takes the first alternative present.
const idOf = (item: unknown, idPath: string): string | null => {
  for (const alt of idPath.split('|')) {
    const parts = alt.split('+').map((p) => dig(item, p.trim()));
    if (parts.every((v) => typeof v === 'string' || typeof v === 'number')) return parts.join(':');
  }
  return null;
};

export interface PollerDeps {
  config: Config; catalog: ServiceCatalog; store: ConnectionStore; calls: ServiceCalls; deliver: Deliver;
  // Whether a published, switched-on workflow starts from this trigger; nothing else is polled.
  listening: (connectionId: string, trigger: string) => Promise<boolean>;
  warn: (line: string) => void;
}

// Checks a service for new items on an interval; an item that was seen before never starts a run again, and the first check only notes what is already there.
export class Poller {
  private readonly d: PollerDeps;
  private readonly last = new Map<string, number>();
  private readonly quiet = new Map<string, number>();
  private fresh = 0;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(d: PollerDeps) { this.d = d; }

  start(): void { this.timer ??= setInterval(() => void this.tick().catch(() => {}), this.d.config.connectionPollMinMs); this.timer.unref?.(); }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  // Each check that finds nothing new waits a little longer, up to connectionPollBackoff times the interval; one new item brings it back.
  private waitFor(key: string, t: Poll): number { return this.intervalOf(t) * Math.min(this.d.config.connectionPollBackoff, 1 + (this.quiet.get(key) ?? 0)); }

  intervalOf(t: Poll): number { return Math.min(this.d.config.connectionPollMaxMs, Math.max(this.d.config.connectionPollMinMs, t.intervalMs ?? this.d.config.connectionPollMs)); }

  async tick(force = false): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let started = 0;
    try {
      for (const rec of this.d.store.list()) {
        const def = this.d.catalog.get(rec.service);
        for (const t of def?.triggers ?? []) {
          if (t.kind !== 'polling' || !def) continue;
          const key = `${rec.id}:${t.id}`;
          if (!force && Date.now() - (this.last.get(key) ?? 0) < this.waitFor(key, t)) continue;
          if (!(await this.d.listening(rec.id, t.id))) continue;
          this.last.set(key, Date.now());
          try { this.fresh = 0; started += await this.poll(rec.id, def, t); this.quiet.set(key, this.fresh ? 0 : (this.quiet.get(key) ?? 0) + 1); } catch (e) { this.d.warn(`Checking ${rec.name} for ${t.id} failed: ${e instanceof Error ? e.message : String(e)}`); }
        }
      }
    } finally { this.running = false; }
    return started;
  }

  async poll(connectionId: string, def: ServiceDefinition, t: Poll): Promise<number> {
    const rec = this.d.store.get(connectionId)!;
    const key = `${connectionId}:${t.id}`;
    const state = this.d.store.poll(key);
    if (def.transport === 'code') return this.pollCode(rec, def, t, key, state);
    const c = t.cursor;
    if (c?.start && !state?.cursor) {
      this.d.store.setPoll(key, { seen: [], cursor: await this.startingPoint(rec, def, t, c.start) });
      return 0;
    }
    const got = await this.read(rec, def, t, state?.cursor);
    if (got !== 'gone' && got.seeded) {
      this.d.store.setPoll(key, { seen: [], cursor: got.next });
      return 0;
    }
    if (got === 'gone') {
      this.d.store.setPoll(key, { seen: [], cursor: await this.startingPoint(rec, def, t, c!.start!) });
      return 0;
    }
    const items = t.tail ? got.items.slice(-t.tail) : got.items;
    const ids = items.map((i) => idOf(i, t.idPath));
    const seen = new Set(state?.seen ?? []);
    const fresh = items.map((item, i) => ({ item, id: ids[i] })).filter((x): x is { item: unknown; id: string } => x.id !== null && !seen.has(x.id));
    this.fresh = fresh.length;
    const next = c?.from === 'body' ? got.next : c && items.length ? token(dig(c.from === 'last' ? items[items.length - 1] : items[0], c.path), c.match) : undefined;
    const oldestFirst = Boolean(t.tail) || c?.from === 'last';
    let started = 0;
    if (state) for (const { item, id } of oldestFirst ? fresh : [...fresh].reverse()) started += await this.d.deliver({ connectionId, service: def.id, trigger: t.id, key: id, payload: item });
    const all = [...(state?.seen ?? []), ...fresh.map((f) => f.id)];
    const cursor = next ?? state?.cursor;
    this.d.store.setPoll(key, { seen: all.slice(-this.d.config.connectionSeenIds), ...(cursor !== undefined ? { cursor } : {}) });
    return started;
  }

  // A code trigger pages itself; 'gone' (a changed mailbox, a reset stream) re-seeds without starting runs.
  private async pollCode(rec: ConnectionRecord, def: ServiceDefinition, t: Poll, key: string, state: ReturnType<ConnectionStore['poll']>): Promise<number> {
    let got = await this.d.calls.pollCode(rec, def, t.id, state?.cursor);
    const seeding = !state || got === 'gone';
    if (got === 'gone') got = await this.d.calls.pollCode(rec, def, t.id, undefined);
    if (got === 'gone') throw new Error(`${def.name} could not start ${t.id} over.`);
    const fresh = got.items.map((item) => ({ item, id: idOf(item, t.idPath) })).filter((x): x is { item: unknown; id: string } => x.id !== null && (seeding || !state!.seen.includes(x.id)));
    this.fresh = seeding ? 0 : fresh.length;
    let started = 0;
    if (!seeding) for (const { item, id } of fresh) started += await this.d.deliver({ connectionId: rec.id, service: def.id, trigger: t.id, key: id, payload: item });
    const seen = [...(seeding ? [] : state!.seen), ...fresh.map((f) => f.id)];
    const cursor = got.next ?? (seeding ? undefined : state?.cursor);
    this.d.store.setPoll(key, { seen: seen.slice(-this.d.config.connectionSeenIds), ...(cursor !== undefined ? { cursor } : {}) });
    return started;
  }

  private async read(rec: ConnectionRecord, def: ServiceDefinition, t: Poll, cursor: string | undefined): Promise<{ items: unknown[]; next: string | undefined; seeded?: boolean } | 'gone'> {
    const c = t.cursor;
    const items: unknown[] = [];
    let page: string | undefined;
    let next: string | undefined;
    for (let n = 0; n < this.d.config.connectionPollPages; n++) {
      const res = await this.d.calls.poll(rec, def, t, cursor, c?.page && page ? { [c.page.param]: page } : undefined);
      if (res.status === 410 && c?.start) return 'gone';
      if (c?.seedStatus === res.status) { const first = token(dig(res.body, c.path), c.match); if (first !== undefined) return { items: [], next: first, seeded: true }; }
      if (!res.ok) throw new Error(`${def.name} answered ${res.status}.`);
      const found = t.itemsPath ? dig(res.body, t.itemsPath) : res.body;
      if (Array.isArray(found)) items.push(...found);
      else if (found && typeof found === 'object') items.push(found);
      if (c?.from === 'body') next = token(dig(res.body, c.path), c.match) ?? next;
      page = c?.page ? token(dig(res.body, c.page.path), c.page.match) : undefined;
      if (!page) break;
    }
    return { items, next };
  }

  private async startingPoint(rec: ConnectionRecord, def: ServiceDefinition, t: Poll, start: NonNullable<NonNullable<Poll['cursor']>['start']>): Promise<string> {
    const c = t.cursor!;
    let page: string | undefined;
    for (let n = 0; n < this.d.config.connectionPollPages; n++) {
      const query = { ...(start.query as Record<string, unknown> | undefined), ...(c.page && page ? { [c.page.param]: page } : {}) };
      const res = await this.d.calls.send(rec, def, buildRequest(def.baseUrl, { method: 'GET', path: start.path, query }, {}, rec.settings));
      if (!res.ok) throw new Error(`${def.name} answered ${res.status}.`);
      const found = token(dig(res.body, start.valuePath), c.match);
      if (found) return found;
      page = c.page ? token(dig(res.body, c.page.path), c.page.match) : undefined;
      if (!page) break;
    }
    throw new Error(`${def.name} gave no starting point for ${t.id}.`);
  }
}
