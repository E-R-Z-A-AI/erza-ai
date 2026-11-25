import { createHash, randomBytes } from 'node:crypto';
import { isRecord, type Store } from '../../shared/store.ts';
import type { AskKind } from './port.ts';

export type TokenStep = 'answer' | 'confirm';
export interface TokenRecord { kind?: AskKind; runId: string; interruptId: string; decision: 'approve' | 'reject'; step: TokenStep; expiresAt: number; used: boolean }
export type Taken = { ok: true; record: TokenRecord } | { ok: false; why: 'unknown' | 'used' | 'expired' };

const FILE = 'approval-tokens.json';
const hash = (token: string) => createHash('sha256').update(token).digest('base64url');

// Opaque, single-use answers to one approval. Only a hash is kept, so a copy of this file answers nothing.
export class ActionTokens {
  private readonly store: Store;
  private readonly now: () => number;

  constructor(store: Store, now: () => number = Date.now) { this.store = store; this.now = now; }

  private read(): Record<string, TokenRecord> {
    return this.store.readJsonOrAside<Record<string, TokenRecord>>(FILE, {}, isRecord);
  }

  private write(all: Record<string, TokenRecord>): void {
    const t = this.now();
    for (const [k, v] of Object.entries(all)) if (v.expiresAt < t - 3_600_000) delete all[k];
    this.store.writeJson(FILE, all);
  }

  issue(rec: Omit<TokenRecord, 'used'>): string {
    const token = randomBytes(16).toString('base64url');
    const all = this.read();
    all[hash(token)] = { ...rec, used: false };
    this.write(all);
    return token;
  }

  // Marks the token used in the same step it is read, so two taps never both pass.
  take(token: string): Taken {
    const all = this.read();
    const rec = all[hash(token)];
    if (!rec) return { ok: false, why: 'unknown' };
    if (rec.used) return { ok: false, why: 'used' };
    if (rec.expiresAt <= this.now()) return { ok: false, why: 'expired' };
    rec.used = true;
    this.write(all);
    return { ok: true, record: rec };
  }

  revoke(interruptId: string): void {
    const all = this.read();
    let changed = false;
    for (const rec of Object.values(all)) if (rec.interruptId === interruptId && !rec.used) { rec.used = true; changed = true; }
    if (changed) this.write(all);
  }

  revokeAll(): void {
    const all = this.read();
    for (const rec of Object.values(all)) rec.used = true;
    this.write(all);
  }

  pending(): number {
    const t = this.now();
    return new Set(Object.values(this.read()).filter((r) => !r.used && r.expiresAt > t).map((r) => r.interruptId)).size;
  }
}
