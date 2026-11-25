import fs from 'node:fs';
import path from 'node:path';
import type { SkillMergeDraft } from '../../../../../contracts/api.ts';
import type { Store } from '../../../shared/store.ts';

const DIR = 'skill-merge-drafts';
const OUTPUTS = 'skill-merge-outputs.json';
const ID = /^[0-9a-f-]{36}$/;

interface Stored { draft: SkillMergeDraft; expiresAt: number }

// Drafts wait in the data folder until saved over, discarded or expired; outputs remember which folders a merge wrote.
export class MergeDrafts {
  private readonly store: Store;
  private readonly ttlMs: number;
  constructor(store: Store, ttlMs: number) { this.store = store; this.ttlMs = ttlMs; }

  // Reading an expired draft removes it; returns how many were removed.
  sweep(): number {
    const files = this.store.listJson(DIR);
    return files.filter((file) => !this.read(path.basename(file, '.json'))).length;
  }

  put(draft: SkillMergeDraft): void {
    this.sweep();
    this.store.writeJson(`${DIR}/${draft.id}.json`, { draft, expiresAt: Date.now() + this.ttlMs } satisfies Stored);
  }

  get(id: string): SkillMergeDraft | null { return this.read(id)?.draft ?? null; }

  list(): SkillMergeDraft[] {
    return this.store.listJson(DIR).flatMap((file) => this.read(path.basename(file, '.json'))?.draft ?? []);
  }

  remove(id: string): boolean {
    if (!this.read(id)) return false;
    fs.rmSync(this.file(id), { force: true });
    return true;
  }

  isOutput(dir: string): boolean { return this.outputs().includes(dir); }

  markOutput(dir: string): void {
    if (!this.isOutput(dir)) this.store.writeJson(OUTPUTS, [...this.outputs(), dir]);
  }

  private read(id: string): Stored | null {
    if (!ID.test(id)) return null;
    let stored: Stored | null;
    try { stored = this.store.readJson<Stored | null>(`${DIR}/${id}.json`, null); } catch { stored = null; }
    if (stored && stored.expiresAt > Date.now()) return stored;
    fs.rmSync(this.file(id), { force: true });
    return null;
  }

  private file(id: string): string { return path.join(this.store.dir, DIR, `${id}.json`); }

  private outputs(): string[] {
    try {
      const raw = this.store.readJson<unknown>(OUTPUTS, []);
      return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : [];
    } catch { return []; }
  }
}
