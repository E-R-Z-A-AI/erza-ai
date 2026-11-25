import { randomUUID } from 'node:crypto';
import type { InboxItem } from '../../../../contracts/api.ts';
import type { ViewId } from '../../../../contracts/guide.ts';
import type { Store } from '../../shared/store.ts';
import { DISMISS } from './sources.ts';

const FILE = 'inbox-notes.json';

interface Open { label: string; view: ViewId; path: string }
interface Stored { id: string; title: string; message: string; at: string; projectId?: string; sample?: true; open?: Open }

// Notes a workflow's notify step leaves when no outside address is set; the oldest are dropped past the cap.
export class InboxNotes {
  private readonly store: Store;
  private readonly max: number;
  private readonly chars: number;
  private readonly changed: () => void;
  private readonly projectName: (id: string) => string | undefined;
  constructor(store: Store, limits: { max: number; chars: number }, changed: () => void = () => {}, projectName: (id: string) => string | undefined = () => undefined) { this.store = store; this.max = limits.max; this.chars = limits.chars; this.changed = changed; this.projectName = projectName; }

  private read(): Stored[] {
    const raw = this.store.readJsonOrAside<Partial<Stored>[]>(FILE, [], Array.isArray);
    return raw.filter((n): n is Stored => !!n && typeof n.id === 'string' && typeof n.title === 'string' && typeof n.message === 'string' && typeof n.at === 'string');
  }

  add(note: { title: string; message: string; projectId?: string | null; open?: Open }, sample?: true): string {
    const clip = (s: string) => (s.length > this.chars ? `${s.slice(0, this.chars)}...` : s);
    const id = randomUUID();
    this.store.writeJson(FILE, [...this.read(), { id, title: clip(note.title), message: clip(note.message), at: new Date().toISOString(), ...(note.projectId ? { projectId: note.projectId } : {}), ...(note.open ? { open: note.open } : {}), ...(sample ? { sample } : {}) }].slice(-this.max));
    this.changed();
    return id;
  }

  remove(id: string): void {
    this.store.writeJson(FILE, this.read().filter((n) => n.id !== id));
    this.changed();
  }

  items(): InboxItem[] {
    return this.read().map((n) => {
      const id = `note:${n.id}`;
      return { id, kind: 'note', projectId: n.projectId ?? null, projectName: (n.projectId && this.projectName(n.projectId)) || null, title: n.title, detail: n.message, since: n.at, tone: 'neutral', open: n.open && n.projectId ? { label: n.open.label, view: n.open.view, projectId: n.projectId, path: n.open.path } : { label: 'Read', view: 'inbox', projectId: n.projectId ?? null }, action: null, dismiss: DISMISS(id), ...(n.sample ? { sample: n.sample } : {}) };
    });
  }
}
