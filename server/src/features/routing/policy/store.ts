import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { PersonaExecutors, PolicyPatch, RoutingLevel, RoutingMode, RoutingPolicy, RoutingPolicyFile, WorkSource } from '../../../../../contracts/api.ts';
import { writeAtomic } from '../../../shared/atomic-write.ts';
import type { Config } from '../../../shared/config.ts';
import { applyPatch } from './merge.ts';
import { lowers, validatePatch, type ValidateContext } from './validate.ts';

const EMPTY: RoutingPolicyFile = { version: 1, settings: {}, projects: {}, personas: {} };

export const policyHash = (p: RoutingPolicy): string => createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 16);

export class RoutingPolicyStore {
  private readonly config: Config;
  private shipped: RoutingPolicy | null = null;
  private user: { at: number; file: RoutingPolicyFile; problem: string | null } | null = null;

  constructor(config: Config) { this.config = config; }

  base(): RoutingPolicy {
    this.shipped ??= JSON.parse(fs.readFileSync(this.config.routingPolicyFile, 'utf8')) as RoutingPolicy;
    return this.shipped;
  }

  private read(): { file: RoutingPolicyFile; problem: string | null } {
    const f = this.config.routingPolicyUserFile;
    let stamp = 0;
    try { stamp = fs.statSync(f).mtimeMs; } catch { return { file: EMPTY, problem: null }; }
    if (this.user && this.user.at === stamp) return this.user;
    let file = EMPTY;
    let problem: string | null = null;
    try {
      const raw = JSON.parse(fs.readFileSync(f, 'utf8')) as Partial<RoutingPolicyFile>;
      file = { version: 1, settings: raw.settings ?? {}, projects: raw.projects ?? {}, personas: raw.personas ?? {} };
      const checked = this.check(file);
      if (checked) { file = EMPTY; problem = checked; }
    } catch (e) { problem = `Your routing file ${f} was not used: ${(e as Error).message}.`; }
    this.user = { at: stamp, file, problem };
    return this.user;
  }

  private check(file: RoutingPolicyFile): string | null {
    const open = { profileIds: new Set<string>(), effortProfiles: new Set(this.config.effortProfiles.map((p) => p.id)), availableTiers: new Set(this.base().tiers), myRulesMax: this.config.routingMyRulesMax, ruleTextChars: this.config.routingRuleTextChars, instructionsMaxChars: this.config.routingInstructionsMaxChars };
    const runs = [validatePatch('settings', file.settings, this.base(), this.base(), open), ...(['projects', 'personas'] as const).flatMap((lv) => Object.values(file[lv]).map((p) => validatePatch(lv, { myRules: p.myRules, instructions: p.instructions }, this.base(), this.base(), open)))];
    const failed = runs.flatMap((r) => r.errors)[0];
    return failed ? `Your routing file ${this.config.routingPolicyUserFile} was not used: ${failed.message}` : null;
  }

  file(): RoutingPolicyFile { return this.read().file; }
  problem(): string | null { return this.read().problem; }

  settings(): RoutingPolicy { return applyPatch(this.base(), this.file().settings, false); }

  effective(projectId?: string, personaId?: string): RoutingPolicy {
    const f = this.file();
    return applyPatch(applyPatch(this.settings(), projectId ? f.projects[projectId] : undefined, true), personaId ? f.personas[personaId] : undefined, true);
  }

  executorsOf(personaId: string): PersonaExecutors | undefined { return this.file().personas[personaId]?.executors; }

  mode(source: WorkSource, projectId?: string, personaId?: string): RoutingMode {
    const f = this.file();
    if (this.config.routingMode === 'off' || !this.config.routingEntryPoints.includes(source)) return 'off';
    return (projectId && f.projects[projectId]?.mode === 'off') || (personaId && f.personas[personaId]?.mode === 'off') || f.settings.mode === 'off' ? 'off' : 'on';
  }

  save(level: RoutingLevel, id: string | null, patch: PolicyPatch, ctx: ValidateContext, confirmed: boolean): { file: RoutingPolicyFile; warnings: ReturnType<typeof validatePatch>['warnings']; loosened: string[] } {
    const parent = level === 'settings' ? this.base() : this.settings();
    const run = validatePatch(level, patch, parent, this.base(), ctx);
    const refused = run.errors[0];
    if (refused) throw Object.assign(new Error(refused.message), { rule: refused.rule, errors: run.errors });
    // A loosening confirmed in an earlier save is not asked again when something else changes.
    const already = level === 'settings' ? lowers(this.base(), this.settings()) : [];
    if (run.loosened.some((l) => !already.includes(l)) && !confirmed) throw Object.assign(new Error(`This loosens a shipped rule: ${run.loosened.join('; ')}. Confirm to save it.`), { rule: 'loosen', errors: [], loosened: run.loosened });
    const file = this.file();
    const next: RoutingPolicyFile = level === 'settings' ? { ...file, settings: patch } : { ...file, [level]: { ...file[level], [id ?? '']: patch } };
    writeAtomic(this.config.routingPolicyUserFile, `${JSON.stringify(next, null, 2)}\n`);
    this.user = null;
    return { file: next, warnings: run.warnings, loosened: run.loosened };
  }

  reset(level: RoutingLevel, id: string | null): RoutingPolicyFile {
    const file = this.file();
    const next: RoutingPolicyFile = level === 'settings' ? { ...file, settings: {} } : { ...file, [level]: Object.fromEntries(Object.entries(file[level]).filter(([k]) => k !== id)) };
    writeAtomic(this.config.routingPolicyUserFile, `${JSON.stringify(next, null, 2)}\n`);
    this.user = null;
    return next;
  }

  loosened(): string[] { return lowers(this.base(), this.settings()); }
}
