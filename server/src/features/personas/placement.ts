import { PERSONA_DENIABLE, type PersonaDeniable, type PersonaOverlay, type PersonaPlacement, type ProjectLinks } from '../../../../contracts/api.ts';
import type { Store } from '../../shared/store.ts';

const FILE = 'persona-projects.json';
interface PlacementFile { version: 1; personas: Record<string, PersonaPlacement>; recovered?: true }

const links = (v: unknown): v is ProjectLinks => v === null || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
const overlayOk = (o: unknown): boolean => {
  const x = o as Partial<PersonaOverlay> | null;
  return !!x && typeof x.extra === 'string' && (x.profileId === null || typeof x.profileId === 'string') && Array.isArray(x.denies) && x.denies.every((d) => (PERSONA_DENIABLE as readonly string[]).includes(d)) && typeof x.updatedAt === 'string';
};
const shapeOk = (f: unknown): f is PlacementFile => {
  const x = f as PlacementFile | null;
  return !!x && x.version === 1 && !!x.personas && typeof x.personas === 'object' && Object.values(x.personas).every((p) => !!p && links(p.projects) && !!p.inProject && Object.values(p.inProject).every(overlayOk));
};

export class PersonaPlacements {
  private file: PlacementFile;
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    this.file = { version: 1, personas: {} };
    let raw: unknown = null;
    let unreadable = false;
    try { raw = store.readJson<unknown>(FILE, null); } catch { unreadable = true; }
    if (raw !== null && !unreadable && shapeOk(raw)) this.file = raw;
    else if (raw !== null || unreadable) {
      try { store.quarantine(FILE); } catch { /* the original stays where it is */ }
      this.file = { version: 1, personas: {}, recovered: true };
      this.save();
    }
  }

  // After a file could not be read, a persona with no entry is refused in every project until the person chooses again.
  get recovered(): boolean { return this.file.recovered === true; }

  placement(personaId: string): PersonaPlacement { return this.file.personas[personaId] ?? { projects: null, inProject: {} }; }

  placed(personaId: string, projectId: string | null): boolean {
    const entry = this.file.personas[personaId];
    if (!entry) return !this.recovered;
    return entry.projects === null || (projectId !== null && entry.projects.includes(projectId));
  }

  overlay(personaId: string, projectId: string): PersonaOverlay | null { return this.file.personas[personaId]?.inProject[projectId] ?? null; }

  setProjects(personaId: string, projects: ProjectLinks): void {
    const entry = this.placement(personaId);
    const kept = projects === null ? entry.inProject : Object.fromEntries(Object.entries(entry.inProject).filter(([id]) => projects.includes(id)));
    this.file.personas[personaId] = { projects, inProject: kept };
    this.save();
  }

  setOverlay(personaId: string, projectId: string, fields: Omit<PersonaOverlay, 'updatedAt'>): void {
    const entry = this.placement(personaId);
    this.file.personas[personaId] = { ...entry, inProject: { ...entry.inProject, [projectId]: { ...fields, updatedAt: new Date().toISOString() } } };
    this.save();
  }

  clearOverlay(personaId: string, projectId: string): void {
    const entry = this.file.personas[personaId];
    if (!entry?.inProject[projectId]) return;
    const { [projectId]: _gone, ...rest } = entry.inProject;
    this.file.personas[personaId] = { ...entry, inProject: rest };
    this.save();
  }

  forgetProject(projectId: string): void {
    let touched = false;
    for (const [id, entry] of Object.entries(this.file.personas)) {
      if (entry.projects?.includes(projectId) || entry.inProject[projectId]) {
        const { [projectId]: _gone, ...rest } = entry.inProject;
        this.file.personas[id] = { projects: entry.projects ? entry.projects.filter((p) => p !== projectId) : null, inProject: rest };
        touched = true;
      }
    }
    if (touched) this.save();
  }

  forgetPersona(personaId: string): void {
    if (!(personaId in this.file.personas)) return;
    delete this.file.personas[personaId];
    this.save();
  }

  private save(): void { this.store.writeJson(FILE, this.file); }
}

export const unionDenies = (a: readonly PersonaDeniable[], b: readonly PersonaDeniable[]): PersonaDeniable[] => [...new Set([...a, ...b])];
