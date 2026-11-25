import type { Store } from '../../shared/store.ts';

const FILE = 'skill-pins.json';
export interface Pin { fingerprint: string; pinnedAt: string }
type Pins = Record<string, Record<string, Pin>>;

export class SkillPins {
  private readonly store: Store;
  constructor(store: Store) { this.store = store; }

  private read(): Pins {
    try { return this.store.readJson<Pins>(FILE, {}); } catch { this.store.quarantine(FILE); return {}; }
  }

  get(projectId: string, skillId: string): Pin | undefined { return this.read()[projectId]?.[skillId]; }

  set(projectId: string, skillId: string, fingerprint: string): Pin {
    const all = this.read();
    const pin = { fingerprint, pinnedAt: new Date().toISOString() };
    all[projectId] = { ...all[projectId], [skillId]: pin };
    this.store.writeJson(FILE, all);
    return pin;
  }

  forgetProject(projectId: string): void {
    const all = this.read();
    if (!all[projectId]) return;
    delete all[projectId];
    this.store.writeJson(FILE, all);
  }

  remove(projectId: string, skillId: string): void {
    const all = this.read();
    if (!all[projectId]?.[skillId]) return;
    delete all[projectId][skillId];
    this.store.writeJson(FILE, all);
  }
}
