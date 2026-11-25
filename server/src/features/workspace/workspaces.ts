import { randomUUID } from 'node:crypto';
import type { Workspace } from '../../../../contracts/api.ts';
import { isRecord, type Store } from '../../shared/store.ts';

const FILE = 'workspaces.json';

const isWorkspace = (w: unknown): w is Workspace => !!w && typeof w === 'object' && typeof (w as Workspace).id === 'string' && (w as Workspace).id !== '' && typeof (w as Workspace).name === 'string';

// Who owns what: every project belongs to one workspace. This release creates and serves a single personal one.
export class Workspaces {
  private readonly all: Workspace[];
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    const raw = store.readJsonOrAside<{ workspaces: unknown[] }>(FILE, { workspaces: [] }, (v) => isRecord(v) && Array.isArray(v.workspaces));
    this.all = raw.workspaces.filter(isWorkspace);
    if (this.all.length === 0) {
      this.all.push({ id: `ws_${randomUUID()}`, name: 'Personal', kind: 'personal', createdAt: new Date().toISOString() });
      this.save();
    }
  }

  // The one place a request is mapped to a workspace; with sign-in, the caller's workspace is resolved here.
  current(): Workspace { return this.all[0]; }

  has(id: unknown): boolean { return this.all.some((w) => w.id === id); }

  // Where new general projects are created: the owner's last choice, else the configured default.
  projectsHome(fallback: string): string {
    const chosen = this.current().projectsHome;
    return typeof chosen === 'string' && chosen ? chosen : fallback;
  }

  rememberProjectsHome(dir: string): void {
    if (this.current().projectsHome === dir) return;
    this.current().projectsHome = dir;
    this.save();
  }

  private save(): void { this.store.writeJson(FILE, { workspaces: this.all }); }
}
