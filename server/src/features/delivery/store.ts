import type { DeliveryClient, DeliveryDeployment, DeliveryFeedback, DeploymentMode, UsageCounts, UsageDay } from '../../../../contracts/delivery.ts';
import { migrate, type Database, type DatabaseProviders, type Migration } from '../../shared/infrastructure/database/index.ts';

export const DELIVERY_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-delivery',
    up: `CREATE TABLE delivery_client (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE delivery_deployment (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, workflow_id TEXT, audience TEXT NOT NULL, url TEXT NOT NULL, mode TEXT NOT NULL, usage_token_ref TEXT, created_at TEXT NOT NULL);
CREATE TABLE delivery_usage_day (deployment_id TEXT NOT NULL, day TEXT NOT NULL, release INTEGER NOT NULL, counts JSONB NOT NULL, cost_usd DOUBLE PRECISION, pulled_at TEXT NOT NULL, PRIMARY KEY (deployment_id, day));
CREATE TABLE delivery_feedback (id TEXT PRIMARY KEY, deployment_id TEXT NOT NULL, imported_at TEXT NOT NULL, items JSONB NOT NULL, drafts JSONB NOT NULL, missing JSONB NOT NULL);`,
  },
];

interface DeploymentRow { id: string; client_id: string; workflow_id: string | null; audience: string; url: string; mode: string; usage_token_ref: string | null; created_at: string }
export interface StoredDeployment extends DeliveryDeployment { usageTokenRef: string | null }

const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
const deploymentOf = (r: DeploymentRow): StoredDeployment => ({
  id: r.id, clientId: r.client_id, workflowId: r.workflow_id, audience: r.audience, url: r.url, mode: r.mode as DeploymentMode,
  usageTokenRef: r.usage_token_ref, hasUsageToken: !!r.usage_token_ref, createdAt: r.created_at,
});

export class DeliveryStore {
  private ready: Promise<Database> | null = null;
  private readonly databases: DatabaseProviders;
  constructor(databases: DatabaseProviders) { this.databases = databases; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'delivery', DELIVERY_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async clients(): Promise<DeliveryClient[]> {
    const rows = await (await this.db()).query<{ id: string; name: string; created_at: string }>('SELECT * FROM delivery_client ORDER BY name');
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }));
  }

  async addClient(c: DeliveryClient): Promise<void> { await (await this.db()).run('INSERT INTO delivery_client (id, name, created_at) VALUES ($1, $2, $3)', [c.id, c.name, c.createdAt]); }

  async removeClient(id: string): Promise<void> { await (await this.db()).run('DELETE FROM delivery_client WHERE id = $1', [id]); }

  async deployments(): Promise<StoredDeployment[]> {
    return (await (await this.db()).query<DeploymentRow>('SELECT * FROM delivery_deployment ORDER BY created_at')).map(deploymentOf);
  }

  async deployment(id: string): Promise<StoredDeployment | null> {
    const row = (await (await this.db()).query<DeploymentRow>('SELECT * FROM delivery_deployment WHERE id = $1', [id]))[0];
    return row ? deploymentOf(row) : null;
  }

  async addDeployment(d: StoredDeployment): Promise<void> {
    await (await this.db()).run(
      'INSERT INTO delivery_deployment (id, client_id, workflow_id, audience, url, mode, usage_token_ref, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [d.id, d.clientId, d.workflowId, d.audience, d.url, d.mode, d.usageTokenRef, d.createdAt],
    );
  }

  async setUsageTokenRef(id: string, ref: string | null): Promise<void> { await (await this.db()).run('UPDATE delivery_deployment SET usage_token_ref = $2 WHERE id = $1', [id, ref]); }

  async removeDeployment(id: string): Promise<void> {
    const db = await this.db();
    await db.run('DELETE FROM delivery_usage_day WHERE deployment_id = $1', [id]);
    await db.run('DELETE FROM delivery_feedback WHERE deployment_id = $1', [id]);
    await db.run('DELETE FROM delivery_deployment WHERE id = $1', [id]);
  }

  async putUsage(u: UsageDay): Promise<void> {
    const db = await this.db();
    await db.run('DELETE FROM delivery_usage_day WHERE deployment_id = $1 AND day = $2', [u.deploymentId, u.day]);
    await db.run('INSERT INTO delivery_usage_day (deployment_id, day, release, counts, cost_usd, pulled_at) VALUES ($1, $2, $3, $4, $5, $6)', [u.deploymentId, u.day, u.release, JSON.stringify(u.counts), u.costUsd, u.pulledAt]);
  }

  async usage(deploymentId: string): Promise<UsageDay[]> {
    const rows = await (await this.db()).query<{ deployment_id: string; day: string; release: number; counts: unknown; cost_usd: number | null; pulled_at: string }>('SELECT * FROM delivery_usage_day WHERE deployment_id = $1 ORDER BY day DESC', [deploymentId]);
    return rows.map((r) => ({ deploymentId: r.deployment_id, day: r.day, release: Number(r.release), counts: json<UsageCounts>(r.counts), costUsd: r.cost_usd === null ? null : Number(r.cost_usd), pulledAt: r.pulled_at }));
  }

  async addFeedback(f: DeliveryFeedback): Promise<void> {
    await (await this.db()).run('INSERT INTO delivery_feedback (id, deployment_id, imported_at, items, drafts, missing) VALUES ($1, $2, $3, $4, $5, $6)', [f.id, f.deploymentId, f.importedAt, JSON.stringify(f.items), JSON.stringify(f.drafts), JSON.stringify(f.missing)]);
  }

  async feedback(deploymentId: string): Promise<DeliveryFeedback[]> {
    const rows = await (await this.db()).query<{ id: string; deployment_id: string; imported_at: string; items: unknown; drafts: unknown; missing: unknown }>('SELECT * FROM delivery_feedback WHERE deployment_id = $1 ORDER BY imported_at DESC', [deploymentId]);
    return rows.map((r) => ({ id: r.id, deploymentId: r.deployment_id, importedAt: r.imported_at, items: json(r.items), drafts: json(r.drafts), missing: json(r.missing) }));
  }
}
