import { targetKey, type ImprovementProposal, type ImprovementState } from '../../../../contracts/improvement.ts';
import { migrate, type Database, type DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';
import { IMPROVEMENT_MIGRATIONS } from './migrations.ts';

interface Row { id: string; target: unknown; project_id: string | null; before: string; after: string; reason: string; evidence: unknown; created_at: string; state: ImprovementState }
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
const toProposal = (r: Row): ImprovementProposal & { projectId: string | null } => ({ id: r.id, target: json(r.target), before: r.before, after: r.after, reason: r.reason, evidence: json(r.evidence), createdAt: r.created_at, state: r.state, projectId: r.project_id });

export type StoredProposal = ImprovementProposal & { projectId: string | null };

// Kept after a decision, so a rejected change is never offered again for the same target and text.
export class ImprovementStore {
  private readonly databases: DatabaseProviders;
  private ready: Promise<Database> | null = null;

  constructor(databases: DatabaseProviders) { this.databases = databases; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'improvement', IMPROVEMENT_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async add(p: ImprovementProposal, projectId: string | null, scope: Scope): Promise<void> {
    await (await this.db()).run('INSERT INTO improvement_proposal (id, target, target_key, project_id, before, after, reason, evidence, created_at, state, scope_kind, scope_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)',
      [p.id, JSON.stringify(p.target), targetKey(p.target), projectId, p.before, p.after, p.reason, JSON.stringify(p.evidence), p.createdAt, p.state, scope.kind, scope.id]);
  }

  async get(id: string, scope: Scope): Promise<StoredProposal | null> {
    if (!this.databases.exists()) return null;
    const r = (await (await this.db()).query<Row>('SELECT * FROM improvement_proposal WHERE id = $1 AND scope_kind = $2 AND scope_id = $3', [id, scope.kind, scope.id]))[0];
    return r ? toProposal(r) : null;
  }

  async list(scope: Scope, states: ImprovementState[], limit: number): Promise<StoredProposal[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<Row>('SELECT * FROM improvement_proposal WHERE scope_kind = $1 AND scope_id = $2 AND state = ANY($3::text[]) ORDER BY created_at DESC LIMIT $4', [scope.kind, scope.id, states, limit])).map(toProposal);
  }

  async openCount(scope: Scope): Promise<number> {
    if (!this.databases.exists()) return 0;
    return Number((await (await this.db()).query<{ n: number }>("SELECT count(*)::int AS n FROM improvement_proposal WHERE scope_kind = $1 AND scope_id = $2 AND state = 'open'", [scope.kind, scope.id]))[0]?.n ?? 0);
  }

  async hasOpen(target: ImprovementProposal['target'], scope: Scope): Promise<boolean> {
    if (!this.databases.exists()) return false;
    return (await (await this.db()).query("SELECT 1 FROM improvement_proposal WHERE target_key = $1 AND state = 'open' AND scope_kind = $2 AND scope_id = $3", [targetKey(target), scope.kind, scope.id])).length > 0;
  }

  // The same change already open, applied or rejected for this target.
  async known(target: ImprovementProposal['target'], after: string, scope: Scope): Promise<ImprovementState | null> {
    if (!this.databases.exists()) return null;
    const rows = await (await this.db()).query<{ state: ImprovementState }>('SELECT state FROM improvement_proposal WHERE target_key = $1 AND after = $2 AND scope_kind = $3 AND scope_id = $4 ORDER BY state', [targetKey(target), after, scope.kind, scope.id]);
    return rows[0]?.state ?? null;
  }

  async rejectedAgainst(target: ImprovementProposal['target'], before: string, scope: Scope): Promise<boolean> {
    if (!this.databases.exists()) return false;
    return (await (await this.db()).query("SELECT 1 FROM improvement_proposal WHERE target_key = $1 AND before = $2 AND state = 'rejected' AND scope_kind = $3 AND scope_id = $4", [targetKey(target), before, scope.kind, scope.id])).length > 0;
  }

  async decide(id: string, from: ImprovementState, to: ImprovementState, scope: Scope): Promise<boolean> {
    return (await (await this.db()).run('UPDATE improvement_proposal SET state = $3, decided_at = $4 WHERE id = $1 AND state = $2 AND scope_kind = $5 AND scope_id = $6', [id, from, to, new Date().toISOString(), scope.kind, scope.id])).changes > 0;
  }
}
