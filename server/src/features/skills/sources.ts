import type { Store } from '../../shared/store.ts';
import { canonicalFolder } from '../projects/index.ts';

const FILE = 'skill-sources.json';

export class SkillSources {
  private readonly store: Store;
  constructor(store: Store) { this.store = store; }

  list(): string[] {
    try {
      const raw = this.store.readJson<unknown>(FILE, []);
      return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : [];
    } catch { this.store.quarantine(FILE); return []; }
  }

  add(input: unknown): string {
    const dir = canonicalFolder(input);
    const all = this.list();
    if (!all.includes(dir)) this.store.writeJson(FILE, [...all, dir]);
    return dir;
  }

  remove(dir: string): boolean {
    const all = this.list();
    if (!all.includes(dir)) return false;
    this.store.writeJson(FILE, all.filter((p) => p !== dir));
    return true;
  }
}
