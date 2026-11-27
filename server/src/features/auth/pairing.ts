import { createHash, randomBytes } from 'node:crypto';
import type { BrowserKind } from '../../shared/security.ts';
import { isRecord, type Store } from '../../shared/store.ts';

const FILE = 'browser-sessions.json';
const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const fresh = (): string => randomBytes(32).toString('base64url');

export interface PairingCode { code: string; expiresInSeconds: number }
export interface DevicePairing extends PairingCode { url: string }

// Browsers hold a session credential obtained by burning a one-time code; the master token never reaches a page.
export class BrowserAuth {
  private readonly codes = new Map<string, { until: number; kind: BrowserKind }>();
  private readonly sessions: Record<string, { until: number; kind: BrowserKind }>;
  private readonly store: Store;
  private readonly codeTtlMs: number;
  private readonly sessionMs: number;
  private readonly now: () => number;

  constructor(store: Store, codeTtlMs: number, sessionMs: number, now: () => number = Date.now) {
    this.store = store; this.codeTtlMs = codeTtlMs; this.sessionMs = sessionMs; this.now = now;
    this.sessions = store.readJsonOrAside<Record<string, { until: number; kind: BrowserKind }>>(FILE, {}, isRecord);
    this.prune();
  }

  issueCode(kind: BrowserKind = 'local'): PairingCode {
    this.prune();
    const code = fresh();
    this.codes.set(hash(code), { until: this.now() + this.codeTtlMs, kind });
    return { code, expiresInSeconds: Math.round(this.codeTtlMs / 1000) };
  }

  redeem(code: string | undefined, kind: BrowserKind): { value: string; maxAgeSeconds: number } | null {
    if (!code) return null;
    const key = hash(code);
    const issued = this.codes.get(key);
    this.codes.delete(key);
    if (!issued || issued.until < this.now() || issued.kind !== kind) return null;
    const value = fresh();
    this.sessions[hash(value)] = { until: this.now() + this.sessionMs, kind };
    this.save();
    return { value, maxAgeSeconds: Math.round(this.sessionMs / 1000) };
  }

  kind(value: string | undefined): BrowserKind | undefined {
    const session = value ? this.sessions[hash(value)] : undefined;
    return session && session.until > this.now() ? session.kind : undefined;
  }

  revokeAll(): number {
    const n = Object.keys(this.sessions).length;
    for (const key of Object.keys(this.sessions)) delete this.sessions[key];
    this.codes.clear();
    this.save();
    return n;
  }

  private prune(): void {
    const now = this.now();
    for (const [key, c] of this.codes) if (c.until < now) this.codes.delete(key);
    let changed = false;
    for (const [key, session] of Object.entries(this.sessions)) if (!(session?.until >= now)) { delete this.sessions[key]; changed = true; }
    if (changed) this.save();
  }

  private save(): void { this.store.writeJson(FILE, this.sessions); }
}
