import type { SavedSkillSet } from '../../../../../contracts/api.ts';
import type { Store } from '../../../shared/store.ts';

const FILE = 'skill-sets.json';
type Sets = Record<string, SavedSkillSet[]>;

// Named, ordered skill sets per project; a name is unique within its project, ignoring case.
export class SavedSkillSets {
  private readonly store: Store;
  constructor(store: Store) { this.store = store; }

  private read(): Sets {
    try { return this.store.readJson<Sets>(FILE, {}); } catch { this.store.quarantine(FILE); return {}; }
  }

  list(projectId: string): SavedSkillSet[] { return this.read()[projectId] ?? []; }

  save(projectId: string, name: string, skills: string[], limit: number): SavedSkillSet | null {
    const all = this.read();
    const rest = (all[projectId] ?? []).filter((s) => s.name.toLowerCase() !== name.toLowerCase());
    if (rest.length >= limit) return null;
    const set = { name, skills, savedAt: new Date().toISOString() };
    all[projectId] = [...rest, set].sort((a, b) => a.name.localeCompare(b.name));
    this.store.writeJson(FILE, all);
    return set;
  }

  remove(projectId: string, name: string): boolean {
    const all = this.read();
    const kept = (all[projectId] ?? []).filter((s) => s.name.toLowerCase() !== name.toLowerCase());
    if (kept.length === (all[projectId] ?? []).length) return false;
    all[projectId] = kept;
    this.store.writeJson(FILE, all);
    return true;
  }

  forgetProject(projectId: string): void {
    const all = this.read();
    if (!all[projectId]) return;
    delete all[projectId];
    this.store.writeJson(FILE, all);
  }
}
