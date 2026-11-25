import type { ProjectLinks } from '../../../../contracts/api.ts';
import type { Store } from '../../shared/store.ts';

const FILE = 'connection-projects.json';
interface PlacementFile { version: 1; connections: Record<string, { projects: ProjectLinks }>; recovered?: true }

const shapeOk = (f: unknown): f is PlacementFile => {
  const x = f as PlacementFile | null;
  return !!x && x.version === 1 && !!x.connections && typeof x.connections === 'object'
    && Object.values(x.connections).every((c) => !!c && (c.projects === null || (Array.isArray(c.projects) && c.projects.every((p) => typeof p === 'string'))));
};

export class ConnectionPlacements {
  private file: PlacementFile = { version: 1, connections: {} };
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    let raw: unknown = null;
    let unreadable = false;
    try { raw = store.readJson<unknown>(FILE, null); } catch { unreadable = true; }
    if (raw !== null && !unreadable && shapeOk(raw)) this.file = raw;
    else if (raw !== null || unreadable) {
      try { store.quarantine(FILE); } catch { /* the original stays where it is */ }
      this.file = { version: 1, connections: {}, recovered: true };
      this.save();
    }
  }

  // After an unreadable file, an account with no entry is usable nowhere until the person chooses again.
  get recovered(): boolean { return this.file.recovered === true; }

  projects(id: string): ProjectLinks { return this.file.connections[id]?.projects ?? null; }

  placed(id: string, projectId: string | null): boolean {
    const entry = this.file.connections[id];
    if (!entry) return !this.recovered;
    return entry.projects === null || (projectId !== null && entry.projects.includes(projectId));
  }

  set(id: string, projects: ProjectLinks): void {
    this.file.connections[id] = { projects };
    this.save();
  }

  forgetConnection(id: string): void {
    if (!(id in this.file.connections)) return;
    delete this.file.connections[id];
    this.save();
  }

  forgetProject(projectId: string): void {
    let touched = false;
    for (const [id, entry] of Object.entries(this.file.connections)) {
      if (entry.projects?.includes(projectId)) { this.file.connections[id] = { projects: entry.projects.filter((p) => p !== projectId) }; touched = true; }
    }
    if (touched) this.save();
  }

  private save(): void { this.store.writeJson(FILE, this.file); }
}
