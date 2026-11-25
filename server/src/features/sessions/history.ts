import { z } from 'zod';
import { SESSION_STATUSES, type ProviderDescriptor, type SessionEvent, type SessionRecord } from '../../../../contracts/api.ts';
import type { Store } from '../../shared/store.ts';

// History outlives versions and can be edited or cut short: unknown status reads as interrupted, bad events drop.
const eventSchema = z.looseObject({ kind: z.string(), seq: z.number(), at: z.string(), turn: z.number() });
const recordSchema = z.looseObject({
  id: z.string().min(1),
  provider: z.string().min(1),
  projectId: z.string(),
  projectName: z.string().catch(''),
  root: z.string(),
  title: z.string().catch(''),
  status: z.enum(SESSION_STATUSES).catch('interrupted'),
  createdAt: z.string(),
  updatedAt: z.string().catch(''),
  providerSessionId: z.string().nullable().catch(null),
  model: z.string().nullable().catch(null),
  mode: z.string().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
  turn: z.number().catch(0),
  droppedEvents: z.number().catch(0),
  events: z.array(z.unknown()).catch([]),
});

// Records written before modes were per provider carried { permissionMode, sandboxMode } for every session.
function legacyMode(options: Record<string, unknown> | undefined, descriptor: ProviderDescriptor | undefined): string | undefined {
  const values = Object.values(options ?? {});
  return descriptor?.modes.find((m) => values.includes(m.value))?.value;
}

// A stored mode is used again on Continue, so one the provider does not offer (an edited file) falls back to its default.
function knownMode(mode: string | undefined, descriptor: ProviderDescriptor | undefined): string {
  if (!descriptor) return mode ?? '';
  return mode && descriptor.modes.some((m) => m.value === mode) ? mode : descriptor.defaultMode;
}

export function parseSessionRecord(raw: unknown, descriptors: Map<string, ProviderDescriptor>): SessionRecord | null {
  const parsed = recordSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { options, mode, events, ...rest } = parsed.data;
  const descriptor = descriptors.get(rest.provider);
  return {
    ...rest,
    updatedAt: rest.updatedAt || rest.createdAt,
    mode: knownMode(mode ?? legacyMode(options, descriptor), descriptor),
    events: events.flatMap((e) => (eventSchema.safeParse(e).success ? [e as SessionEvent] : [])),
  };
}

export class SessionHistory {
  private readonly store: Store;
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private readonly delayMs: number;
  constructor(store: Store, delayMs = 0) { this.store = store; this.delayMs = delayMs; }

  load(descriptors: Map<string, ProviderDescriptor>): SessionRecord[] {
    return this.store.listJson('sessions').flatMap((name) => {
      try {
        const record = parseSessionRecord(this.store.readJson<unknown>(name, null), descriptors);
        return record ? [record] : [];
      } catch { return []; }
    });
  }

  remove(id: string): void { clearTimeout(this.pending.get(id)); this.pending.delete(id); this.store.removeJson(`sessions/${id}.json`); }

  // During a turn: one write per delay at most, whatever the event rate.
  saveSoon(record: SessionRecord): void {
    if (this.delayMs <= 0 || this.pending.has(record.id)) return;
    const timer = setTimeout(() => { this.pending.delete(record.id); this.save(record); }, this.delayMs);
    timer.unref();
    this.pending.set(record.id, timer);
  }

  save(record: SessionRecord): void {
    clearTimeout(this.pending.get(record.id));
    this.pending.delete(record.id);
    // A failed write must not break the run, but it is said: a full disk would otherwise lose history without a word.
    try { this.store.writeJson(`sessions/${record.id}.json`, record); } catch (e) { console.warn(`Session ${record.id} could not be saved: ${(e as Error).message}`); }
  }
}
