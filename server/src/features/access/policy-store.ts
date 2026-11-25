import type { PersonaDeniable } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { migrate, type Database, type DatabaseProviders, type Migration } from '../../shared/infrastructure/database/index.ts';
import { parsePolicyPatch, resolvePolicy, type Policy, type PolicyLayer, type PolicyLevel, type PolicyPatch } from './policy.ts';
import type { Actor, Scope } from './types.ts';

export const POLICY_MIGRATIONS: readonly Migration[] = [
  { id: '001-policy', up: 'CREATE TABLE policy (level TEXT NOT NULL, level_id TEXT NOT NULL, policy JSONB NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (level, level_id));' },
];

export interface PolicyTarget { scope: Scope; projectId?: string; personaId?: string }
type StoredLevel = Exclude<PolicyLevel, 'settings'>;
interface Deps {
  config: Config;
  databases: DatabaseProviders;
  emit: (event: { name: 'policy-changed'; level: string; levelId: string }) => void;
  // A persona's own denied tiers, kept on the persona today.
  personaDenies?: (personaId: string) => readonly PersonaDeniable[] | undefined;
}

// Settings are the top level, so an install with no stored policy behaves exactly as its settings say.
export function settingsPolicy(config: Config): PolicyPatch {
  return { monthlyUsdCap: config.projectBudgetUsdPerMonth || null, dataGuard: { on: config.dataGuard, mode: config.dataGuardMode } };
}

// maskPeople was retired with the people feature (2026-11-22); older rows still hold it and stay readable.
function storedPatch(raw: unknown): PolicyPatch {
  const { maskPeople: _retired, ...rest } = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>;
  if (Array.isArray(rest.locked)) rest.locked = rest.locked.filter((k) => k !== 'maskPeople');
  return parsePolicyPatch(rest);
}

export class PolicyStore {
  private readonly deps: Deps;
  private ready: Promise<Database> | null = null;
  // Only the stored rows: settings and personas change live, so their layers are read on every call.
  private readonly cache = new Map<string, PolicyLayer[]>();

  constructor(deps: Deps) {
    this.deps = deps;
  }

  forget(): void { this.cache.clear(); }

  private db(): Promise<Database> {
    this.ready ??= this.deps.databases.store('structured').then(async (db) => { await migrate(db, 'access-policy', POLICY_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  private keys(t: PolicyTarget): [StoredLevel, string][] {
    return [
      ...(t.scope.kind === 'organisation' ? [['organisation', t.scope.id] as [StoredLevel, string]] : []),
      ['scope', `${t.scope.kind}:${t.scope.id}`],
      ...(t.projectId ? [['project', t.projectId] as [StoredLevel, string]] : []),
      ...(t.personaId ? [['persona', t.personaId] as [StoredLevel, string]] : []),
    ];
  }

  // The layers effective() resolves. The setting is the default budget: a project's own value replaces it, and only a stored ceiling above clamps either.
  async layers(t: PolicyTarget): Promise<PolicyLayer[]> {
    const stored = await this.stored(t);
    const base = settingsPolicy(this.deps.config);
    if (stored.some((l) => l.level === 'project' && l.policy.monthlyUsdCap != null)) delete base.monthlyUsdCap;
    const layers: PolicyLayer[] = [{ level: 'settings', policy: base }, ...stored];
    const denies = t.personaId ? this.deps.personaDenies?.(t.personaId) : undefined;
    if (denies?.length) layers.push({ level: 'persona', policy: { deniedTiers: [...denies] } });
    return layers;
  }

  async effective(t: PolicyTarget): Promise<Policy> { return resolvePolicy(await this.layers(t)); }

  // What stored policies alone say, without the settings: for a caller that applies the live setting itself.
  async storedOnly(t: PolicyTarget): Promise<Policy> { return resolvePolicy(await this.stored(t)); }

  private async stored(t: PolicyTarget): Promise<PolicyLayer[]> {
    if (!this.deps.databases.exists()) return [];
    const key = JSON.stringify([t.scope.kind, t.scope.id, t.projectId ?? '', t.personaId ?? '']);
    const held = this.cache.get(key);
    if (held) return held;
    const db = await this.db();
    const layers: PolicyLayer[] = [];
    for (const [level, id] of this.keys(t)) {
      const row = (await db.query<{ policy: unknown }>('SELECT policy FROM policy WHERE level = $1 AND level_id = $2', [level, id]))[0];
      if (row) layers.push({ level, policy: storedPatch(row.policy) });
    }
    this.cache.set(key, layers);
    return layers;
  }

  async get(level: StoredLevel, id: string): Promise<PolicyPatch | null> {
    if (!this.deps.databases.exists()) return null;
    const row = (await (await this.db()).query<{ policy: unknown }>('SELECT policy FROM policy WHERE level = $1 AND level_id = $2', [level, id]))[0];
    return row ? storedPatch(row.policy) : null;
  }

  async put(level: StoredLevel, id: string, raw: unknown, by: Actor): Promise<PolicyPatch> {
    const policy = parsePolicyPatch(raw);
    await (await this.db()).run(
      'INSERT INTO policy (level, level_id, policy, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (level, level_id) DO UPDATE SET policy = EXCLUDED.policy, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at',
      [level, id, JSON.stringify(policy), `${by.kind}:${by.id}`, new Date().toISOString()],
    );
    this.changed(level, id);
    return policy;
  }

  async remove(level: StoredLevel, id: string): Promise<boolean> {
    if (!this.deps.databases.exists()) return false;
    const { changes } = await (await this.db()).run('DELETE FROM policy WHERE level = $1 AND level_id = $2', [level, id]);
    if (changes) this.changed(level, id);
    return changes > 0;
  }

  private changed(level: string, levelId: string): void {
    this.cache.clear();
    this.deps.emit({ name: 'policy-changed', level, levelId });
  }
}
