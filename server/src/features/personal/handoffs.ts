import { randomUUID } from 'node:crypto';
import type { PersonalHandoff } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';

const FILE = 'personal-handoffs.json';

const valid = (h: unknown): h is PersonalHandoff => !!h && typeof h === 'object'
  && ['id', 'projectId', 'projectName', 'title', 'request', 'createdAt'].every((k) => typeof (h as Record<string, unknown>)[k] === 'string');

// Hand-offs a personal conversation proposed, newest first, waiting for the person; nothing here starts a session.
export class PersonalHandoffs {
  private readonly store: Store;
  private readonly limit: number;
  constructor(store: Store, limit: number) { this.store = store; this.limit = limit; }

  list(): PersonalHandoff[] {
    try {
      const raw = this.store.readJson<unknown>(FILE, []);
      return Array.isArray(raw) ? raw.filter(valid) : [];
    } catch { return []; }
  }

  add(fields: Omit<PersonalHandoff, 'id' | 'createdAt'>): PersonalHandoff {
    const handoff: PersonalHandoff = { ...fields, id: randomUUID(), createdAt: new Date().toISOString() };
    this.store.writeJson(FILE, [handoff, ...this.list()].slice(0, this.limit));
    return handoff;
  }

  require(id: string): PersonalHandoff {
    const found = this.list().find((h) => h.id === id);
    if (!found) throw new HttpError('No such hand-off; it was already started or dismissed.', 404);
    return found;
  }

  remove(id: string): void { this.store.writeJson(FILE, this.list().filter((h) => h.id !== id)); }

  forgetProject(projectId: string): void { if (this.list().some((h) => h.projectId === projectId)) this.store.writeJson(FILE, this.list().filter((h) => h.projectId !== projectId)); }
}
