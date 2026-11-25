import { randomUUID } from 'node:crypto';
import type { PersonaNote } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { Store } from '../../shared/store.ts';
import { clean } from './validate.ts';

const FILE = 'personas-memory.json';

// What the person approved a persona should remember; only accepted notes are ever stored.
export class PersonaNotes {
  private readonly store: Store;
  private readonly config: Pick<Config, 'personaMemoryNotes' | 'agentFieldChars'>;
  private notes: Record<string, PersonaNote[]>;

  constructor(store: Store, config: PersonaNotes['config']) {
    this.store = store;
    this.config = config;
    this.notes = store.readJson<Record<string, PersonaNote[]>>(FILE, {});
  }

  of(personaId: string): PersonaNote[] { return this.notes[personaId] ?? []; }

  // Checked before the persona's revision moves: one line of plain text, no secret, under the cap.
  check(personaId: string, texts: string[]): string[] {
    const lines = texts.map((t, i) => clean(t, `notes[${i}]`, this.config.agentFieldChars, { required: true }));
    if (lines.some((t) => redactSecrets(t).redacted)) throw new HttpError('A note holds what looks like a secret, so it is not kept.');
    if (this.of(personaId).length + lines.length > this.config.personaMemoryNotes) throw new HttpError(`This persona already keeps ${this.config.personaMemoryNotes} notes (ACC_PERSONA_MEMORY_NOTES). Remove one first.`, 409);
    return lines;
  }

  add(personaId: string, texts: string[], proposalId: string | null): PersonaNote[] {
    const at = new Date().toISOString();
    const made = texts.map((text) => ({ id: randomUUID(), text, at, proposalId }));
    this.notes = { ...this.notes, [personaId]: [...this.of(personaId), ...made] };
    this.save();
    return made;
  }

  remove(personaId: string, noteId: string): boolean {
    const left = this.of(personaId).filter((n) => n.id !== noteId);
    if (left.length === this.of(personaId).length) return false;
    this.notes = { ...this.notes, [personaId]: left };
    this.save();
    return true;
  }

  forget(personaId: string): void {
    if (!(personaId in this.notes)) return;
    const { [personaId]: _gone, ...rest } = this.notes;
    this.notes = rest;
    this.save();
  }

  private save(): void { this.store.writeJson(FILE, this.notes); }
}
