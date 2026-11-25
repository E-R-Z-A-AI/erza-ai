import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PERSONA_CHANGE_FIELDS, type FlaggedPersona, type PersonaChange, type PersonaV2, type PersonaV2Fields, type PersonaV2Wire } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { isSensitive } from '../artifacts/index.ts';
import { migratePersona, validPersonaV1 } from './legacy.ts';
import { stripHidden } from '../../shared/scan.ts';
import { PersonaNotes } from './notes.ts';
import { validPersonaV2 } from './validate.ts';

const FILE = 'personas.json';
const BACKUP = 'personas.v1.json';
// Own skill bodies live apart from the records, so the list of personas stays small and the bodies have one source.
const SKILLS_FILE = 'personas-skills.json';

type Stored = { id: string; revision: number; createdAt: string; updatedAt: string };

export const wire = (p: PersonaV2): PersonaV2Wire => ({ ...p, name: p.identity.name, instructions: p.personality.freeText, denies: p.limits.denies, budgetUsdPerMonth: p.limits.budgetUsdPerMonth });
export const fieldsOf = (p: PersonaV2): PersonaV2Fields => {
  const { id: _id, schemaVersion: _v, revision: _r, createdAt: _c, updatedAt: _u, ...fields } = p;
  return fields;
};
const byName = (a: PersonaV2, b: PersonaV2) => a.identity.name.localeCompare(b.identity.name);

export class PersonaStore {
  private readonly items = new Map<string, PersonaV2>();
  private readonly store: Store;
  private readonly config: Config;
  readonly recovered: string | null = null;
  readonly migrated: number = 0;
  // Rows that no longer pass validation: kept as they are, never started, never dropped from the file.
  readonly notes: PersonaNotes;
  private readonly flagged = new Map<string, { row: Record<string, unknown>; reason: string }>();

  constructor(store: Store, config: Config) {
    this.store = store;
    this.config = config;
    this.notes = new PersonaNotes(store, config);
    try {
      const file = store.readJson<{ schemaVersion?: number; personas?: Record<string, unknown>[] }>(FILE, { personas: [] });
      const rows = file.personas ?? [];
      const own = store.readJson<Record<string, unknown>>(SKILLS_FILE, {});
      if (file.schemaVersion === 2) {
        for (const row of rows) {
          const { id, revision, createdAt, updatedAt, schemaVersion: _v, ...stored } = row as Record<string, unknown> & Stored;
          const fields = own[id] === undefined ? stored : { ...stored, skills: { ...(stored.skills as Record<string, unknown> | undefined), own: own[id] } };
          try { this.items.set(id, { id, schemaVersion: 2, revision, createdAt, updatedAt, ...validPersonaV2(fields, config) }); } catch (e) { this.flagged.set(id, { row, reason: (e as Error).message }); }
        }
      } else if (rows.length) {
        const upgraded = rows.map((p) => migratePersona({ ...(p as unknown as Stored), ...validPersonaV1(p, config) }));
        if (store.readJson<unknown>(BACKUP, null) === null) store.writeJson(BACKUP, file);
        for (const p of upgraded) {
          try { this.items.set(p.id, { ...p, ...validPersonaV2(fieldsOf(p) as unknown as Record<string, unknown>, config) }); } catch (e) { this.flagged.set(p.id, { row: p as unknown as Record<string, unknown>, reason: (e as Error).message }); }
        }
        this.migrated = upgraded.length;
        this.save();
      }
    } catch {
      this.items.clear();
      this.recovered = store.quarantine(FILE);
    }
  }

  flaggedReason(id: string): string | null { return this.flagged.get(id)?.reason ?? null; }
  flaggedList(): FlaggedPersona[] {
    return [...this.flagged.entries()].map(([id, f]) => {
      const named = (f.row.identity as { name?: unknown } | undefined)?.name ?? f.row.name;
      return { id, name: typeof named === 'string' && named.trim() ? named.slice(0, this.config.personaItemChars) : 'Unnamed persona', reason: f.reason };
    });
  }
  list(): PersonaV2Wire[] { return [...this.items.values()].sort(byName).map(wire); }
  get(id: string): PersonaV2Wire | undefined { const p = this.items.get(id); return p && wire(p); }

  // The text of its instructions file as it reads now, or null when it has none.
  fileText(p: { instructionsFile: string | null; name: string }): string | null {
    if (!p.instructionsFile) return null;
    // Its text goes to the model: never ERZA's own data folder, and never a file whose purpose is to hold a credential.
    let where: string;
    try { where = fs.realpathSync(path.resolve(p.instructionsFile)); } catch { throw new HttpError(`The instructions file of ${p.name} cannot be read: ${p.instructionsFile}. Fix the path on the Agents page.`, 409); }
    let realData: string;
    try { realData = fs.realpathSync(path.resolve(this.config.dataDir)); } catch { realData = path.resolve(this.config.dataDir); }
    const inside = path.relative(realData, where);
    if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new HttpError("An instructions file cannot be inside ERZA's own data folder.", 409);
    if (isSensitive(where.split(path.sep).join('/'))) throw new HttpError('That file looks like it holds a credential, so its text is never sent to a model.', 409);
    let text: string;
    try {
      const stat = fs.statSync(where);
      if (!stat.isFile()) throw new Error('not a file');
      if (stat.size > this.config.personaInstructionChars * 4) throw new HttpError(`The instructions file of ${p.name} is longer than ${this.config.personaInstructionChars} characters (ACC_PERSONA_INSTRUCTION_CHARS).`, 409);
      text = fs.readFileSync(where, 'utf8');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(`The instructions file of ${p.name} cannot be read: ${p.instructionsFile}. Fix the path on the Agents page.`, 409);
    }
    if (stripHidden(text).removed) throw new HttpError(`The instructions file of ${p.name} holds hidden characters, which a model would read and you cannot see.`, 409);
    if (text.length > this.config.personaInstructionChars) throw new HttpError(`The instructions file of ${p.name} is longer than ${this.config.personaInstructionChars} characters (ACC_PERSONA_INSTRUCTION_CHARS).`, 409);
    return text;
  }

  // A next persona must exist and must not lead back to this one, so a chain of handoffs always ends.
  checkNext(id: string | null, next: string | null): void {
    if (!next) return;
    if (next === id) throw new HttpError('A persona cannot hand its work to itself.');
    const seen = new Set(id ? [id] : []);
    for (let at: string | null = next; at; at = this.items.get(at)?.next ?? null) {
      if (!this.items.has(at)) throw new HttpError('The next persona does not exist.');
      if (seen.has(at)) throw new HttpError('That next persona hands its work back here, so the chain would never end.');
      seen.add(at);
    }
  }

  private unlink(id: string): void { for (const p of this.items.values()) if (p.next === id) this.items.set(p.id, { ...p, next: null }); }

  create(fields: PersonaV2Fields): PersonaV2Wire {
    if (this.items.size >= this.config.personaLimit) throw new HttpError(`There are already ${this.config.personaLimit} personas (ACC_PERSONA_LIMIT).`, 409);
    const now = new Date().toISOString();
    const persona: PersonaV2 = { id: randomUUID(), schemaVersion: 2, revision: 1, ...fields, createdAt: now, updatedAt: now };
    this.items.set(persona.id, persona);
    this.save();
    return wire(persona);
  }

  update(id: string, fields: PersonaV2Fields): PersonaV2Wire {
    const live = this.items.get(id);
    const before = live ?? this.repairable(id);
    if (!before) throw new HttpError('No such persona.', 404);
    if (!live && this.items.size >= this.config.personaLimit) throw new HttpError(`There are already ${this.config.personaLimit} personas (ACC_PERSONA_LIMIT).`, 409);
    this.flagged.delete(id);
    const persona: PersonaV2 = { ...before, ...fields, revision: before.revision + 1, updatedAt: new Date().toISOString() };
    this.items.set(id, persona);
    this.save();
    return wire(persona);
  }

  // The one write a learning proposal reaches. Whatever it carries, limits, tools and knowledge come out byte-equal or nothing is saved.
  applyChange(id: string, change: PersonaChange, proposalId: string | null = null): PersonaV2Wire {
    const before = this.items.get(id);
    if (!before) throw new HttpError('No such persona.', 404);
    const fields = fieldsOf(before);
    const c = change as { field?: unknown; set?: Record<string, unknown>; add?: unknown; remove?: unknown };
    const extra = Object.keys(c).find((k) => !['field', 'set', 'add', 'remove'].includes(k));
    if (extra || (c.field !== 'personality' && c.field !== 'skills' && c.field !== 'notes')) throw new HttpError(`A proposal may change the personality, the bound skills or the notes only, not ${extra ?? String(c.field)}.`, 403);
    if (c.field === 'notes') {
      if (!before.knowledge.learn) throw new HttpError(`${before.identity.name} is not set to learn, so it keeps no notes. Turn on learning on the persona first.`, 409);
      if (c.set !== undefined || c.remove !== undefined || !Array.isArray(c.add) || !c.add.length) throw new HttpError('A notes change adds notes only.', 403);
      this.notes.add(id, this.notes.check(id, c.add), proposalId);
      return this.update(id, fields);
    }
    let next: Record<string, unknown>;
    if (c.field === 'personality') {
      const set = c.set ?? {};
      const bad = Object.keys(set).find((k) => !(PERSONA_CHANGE_FIELDS as readonly string[]).includes(k));
      if (bad || c.add !== undefined || c.remove !== undefined) throw new HttpError(`A proposal may not change ${bad ?? 'skills through the personality'}.`, 403);
      next = { ...fields, personality: { ...fields.personality, ...set } };
    } else {
      if (c.set !== undefined) throw new HttpError('A skills proposal adds or removes skills only.', 403);
      const remove = new Set(Array.isArray(c.remove) ? c.remove.map(String) : []);
      next = { ...fields, skills: { ...fields.skills, library: [...fields.skills.library.filter((s) => !remove.has(s.skillId)), ...(Array.isArray(c.add) ? c.add : [])] } };
    }
    const checked = validPersonaV2(next, this.config);
    const fixed = (f: PersonaV2Fields) => JSON.stringify([f.limits, f.tools, f.knowledge, f.instructionsFile, f.profileId, f.next]);
    if (fixed(checked) !== fixed(fields)) throw new HttpError('A proposal may not change limits, tools, knowledge or where the persona runs.', 403);
    return this.update(id, checked);
  }

  remove(id: string): { id: string; name: string } {
    const flagged = this.flaggedList().find((f) => f.id === id);
    if (flagged) { this.flagged.delete(id); this.unlink(id); this.notes.forget(id); this.save(); return flagged; }
    const before = this.items.get(id);
    if (!before) throw new HttpError('No such persona.', 404);
    this.items.delete(id);
    this.unlink(id);
    this.notes.forget(id);
    this.save();
    return wire(before);
  }

  // A flagged row is rebuilt in place from valid fields: it keeps its id, so cards and workflows that name it still find it.
  private repairable(id: string): PersonaV2 | undefined {
    const row = this.flagged.get(id)?.row;
    if (!row) return undefined;
    const now = new Date().toISOString();
    const revision = typeof row.revision === 'number' && Number.isInteger(row.revision) && row.revision > 0 ? row.revision : 0;
    return { id, schemaVersion: 2, revision, createdAt: typeof row.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(row.createdAt) && !Number.isNaN(Date.parse(row.createdAt)) ? new Date(row.createdAt).toISOString() : now, updatedAt: now } as PersonaV2;
  }

  private save(): void {
    const live = [...this.items.values()].sort(byName);
    const kept = this.flagged.size ? this.store.readJson<Record<string, unknown>>(SKILLS_FILE, {}) : {};
    this.store.writeJson(SKILLS_FILE, {
      ...Object.fromEntries([...this.flagged.keys()].filter((id) => kept[id] !== undefined).map((id) => [id, kept[id]])),
      ...Object.fromEntries(live.filter((p) => p.skills.own.length).map((p) => [p.id, p.skills.own])),
    });
    this.store.writeJson(FILE, { schemaVersion: 2, personas: [...live.map((p) => ({ ...p, skills: { ...p.skills, own: [] } })), ...[...this.flagged.values()].map((f) => f.row)] });
  }
}
