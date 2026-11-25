import { createHash } from 'node:crypto';
import type { PersonaDeniable, PersonaV2, PersonaV2Fields, SessionPersona } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { fenceUntrusted } from '../../shared/untrusted.ts';
import { compilePersona, PersonaCompileError } from './compiler/compile.ts';
import { PersonaPlacements, unionDenies } from './placement.ts';
import { copyOwnSkills, type OwnSkillCopy } from './skill-copies.ts';
import type { PersonaStore } from './store.ts';

export interface PersonaSummary { id: string; name: string; purpose: string; symbol: string | null; profileId: string; denies: PersonaDeniable[] }
// bindings: library skills added to the session and the connections it narrows to (empty: no narrowing).
export interface OpenedPersona { session: SessionPersona; text: string; profileId: string; bindings: PersonaBindings }
export interface PersonaBindings { skills: string[]; mcp: string[]; own: OwnSkillCopy[] }

// What other features may know of a persona; nothing outside this folder imports the store or the v2 record.
export interface PersonaOpener { open(id: string, opts?: { projectId?: string | null }): Promise<OpenedPersona> }

const summary = (p: PersonaV2): PersonaSummary => ({ id: p.id, name: p.identity.name, purpose: p.identity.purpose, symbol: p.identity.symbol, profileId: p.profileId, denies: p.limits.denies });

export class PersonaDirectory implements PersonaOpener {
  private readonly store: PersonaStore;
  private readonly config: Pick<Config, 'personaCompiledChars' | 'personaSkillsDir' | 'untrustedLabelChars'>;
  readonly placements: PersonaPlacements;

  constructor(store: PersonaStore, config: Pick<Config, 'personaCompiledChars' | 'personaSkillsDir' | 'untrustedLabelChars'>, placements: PersonaPlacements) {
    this.store = store;
    this.config = config;
    this.placements = placements;
  }

  get(id: string): PersonaSummary | undefined { const p = this.store.get(id); return p && summary(p); }
  list(): PersonaSummary[] { return this.store.list().map(summary); }

  // The one place a persona becomes the text a session starts with. Fails closed: an unreadable file or an over-long text starts nothing.
  async open(id: string, opts: { projectId?: string | null } = {}): Promise<OpenedPersona> {
    const flagged = this.store.flaggedReason(id);
    if (flagged) throw new HttpError(`This persona needs attention before it can start a session: ${flagged}`, 409);
    const p = this.store.get(id);
    if (!p) throw new HttpError('No such persona.', 404);
    const projectId = opts.projectId ?? null;
    if (!this.placements.placed(id, projectId)) {
      throw new HttpError(this.placements.recovered ? 'ERZA could not read where this persona may be used, so it starts nowhere until you choose again on the persona.' : `${p.identity.name} does not work in this project. Change where it works on the persona.`, 409);
    }
    const overlay = projectId ? this.placements.overlay(id, projectId) : null;
    const text = this.compile(p, p.identity.name) + this.overlayText(overlay?.extra);
    if (text.length > this.config.personaCompiledChars) throw new HttpError(`The persona and its extra instructions for this project are longer than ${this.config.personaCompiledChars} characters (ACC_PERSONA_COMPILED_CHARS).`, 409);
    const denies = unionDenies(p.limits.denies, overlay?.denies ?? []);
    return {
      session: { id: p.id, name: p.identity.name, denies, revision: p.revision, compiledSha: createHash('sha256').update(text).digest('hex'), ceiling: p.limits.ceiling, budgetUsdPerMonth: p.limits.budgetUsdPerMonth },
      text, profileId: overlay?.profileId ?? p.profileId, bindings: { skills: p.skills.library.map((s) => s.skillId), mcp: p.tools.mcp, own: this.ownSkills(p) },
    };
  }

  private ownSkills(p: PersonaV2): OwnSkillCopy[] {
    try { return copyOwnSkills(this.config.personaSkillsDir, p); } catch (e) {
      throw new HttpError(`The own skills of ${p.identity.name} could not be prepared for the session: ${(e as Error).message}`, 409);
    }
  }

  private overlayText(extra: string | undefined): string { return extra ? `\n\nIn this project:\n${extra}` : ''; }

  // A draft's text as the project would get it.
  inProject(text: string, personaId: string, projectId: string): string { return text + this.overlayText(this.placements.overlay(personaId, projectId)?.extra); }

  // The same compile for a draft that is not saved yet (preview, try it, tests).
  compileDraft(fields: PersonaV2Fields): string {
    return this.compile({ id: '', schemaVersion: 2, revision: 0, createdAt: '', updatedAt: '', ...fields }, fields.identity.name);
  }

  private compile(p: PersonaV2, name: string): string {
    const fileText = this.store.fileText({ instructionsFile: p.instructionsFile, name });
    try { return compilePersona(p, { maxChars: this.config.personaCompiledChars, fileText, notes: p.id ? this.store.notes.of(p.id).map((n) => n.text) : [], fence: (t) => fenceUntrusted(t, 'persona-notes', this.config.untrustedLabelChars) }); } catch (e) {
      if (e instanceof PersonaCompileError) throw new HttpError(e.message, 409);
      throw e;
    }
  }
}
