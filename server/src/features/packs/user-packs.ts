import type { PackManifest } from '../../../../contracts/api.ts';
import type { Store } from '../../shared/store.ts';
import { checkManifest } from './manifests.ts';

const FILE = 'user-packs.json';

// The packs a person made, kept as manifests of the same shape as the shipped ones.
export class UserPacks {
  private readonly store: Store;
  constructor(store: Store) { this.store = store; }

  list(): PackManifest[] {
    let raw: unknown;
    try { raw = this.store.readJson<unknown>(FILE, []); } catch { this.store.quarantine(FILE); return []; }
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((m, i) => { try { return [checkManifest(m, `${FILE}#${i}`, true)]; } catch { return []; } });
  }

  get(id: string): PackManifest | undefined { return this.list().find((m) => m.id === id); }

  put(pack: PackManifest): void {
    checkManifest(pack, FILE, true);
    this.store.writeJson(FILE, [...this.list().filter((m) => m.id !== pack.id), pack]);
  }

  delete(id: string): void { this.store.writeJson(FILE, this.list().filter((m) => m.id !== id)); }
}
