import { randomUUID } from 'node:crypto';
import { migrate, type Database, type DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import type { BackgroundModelChoice, BackgroundSetting, ConsentPlan, ProjectConsent } from '../../../../contracts/background.ts';
import { BACKGROUND_MIGRATIONS } from './migrations.ts';

const OWNER = 'owner';
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
export const DEFAULT_SETTING: BackgroundSetting = { choice: { kind: 'ask' }, monthlyCapUsd: null, paused: false };

interface ConsentRow { project_id: string; decided_at: string; decision: ProjectConsent['decision']; model: unknown; shown_plan: unknown }

export class BackgroundStore {
  private readonly databases: DatabaseProviders;
  private ready: Promise<Database> | null = null;

  constructor(databases: DatabaseProviders) { this.databases = databases; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'background', BACKGROUND_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async setting(): Promise<BackgroundSetting> {
    if (!this.databases.exists()) return DEFAULT_SETTING;
    const row = (await (await this.db()).query<{ choice: unknown; monthly_cap_usd: number | null; paused: boolean }>('SELECT choice, monthly_cap_usd, paused FROM background_setting WHERE owner_id = $1', [OWNER]))[0];
    return row ? { choice: json<BackgroundModelChoice>(row.choice), monthlyCapUsd: row.monthly_cap_usd === null ? null : Number(row.monthly_cap_usd), paused: row.paused } : DEFAULT_SETTING;
  }

  async saveSetting(s: BackgroundSetting): Promise<void> {
    await (await this.db()).run('INSERT INTO background_setting (owner_id, choice, monthly_cap_usd, paused) VALUES ($1, $2, $3, $4) ON CONFLICT (owner_id) DO UPDATE SET choice = EXCLUDED.choice, monthly_cap_usd = EXCLUDED.monthly_cap_usd, paused = EXCLUDED.paused', [OWNER, JSON.stringify(s.choice), s.monthlyCapUsd, s.paused]);
  }

  async consent(projectId: string): Promise<ProjectConsent | null> {
    if (!this.databases.exists()) return null;
    const r = (await (await this.db()).query<ConsentRow>('SELECT * FROM project_consent WHERE project_id = $1', [projectId]))[0];
    return r ? { projectId: r.project_id, decidedAt: r.decided_at, decision: r.decision, model: json(r.model), shownPlan: json<ConsentPlan>(r.shown_plan) } : null;
  }

  async consents(): Promise<ProjectConsent[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<ConsentRow>('SELECT * FROM project_consent ORDER BY decided_at DESC')).map((r) => ({ projectId: r.project_id, decidedAt: r.decided_at, decision: r.decision, model: json(r.model), shownPlan: json<ConsentPlan>(r.shown_plan) }));
  }

  async decide(c: ProjectConsent): Promise<void> {
    const db = await this.db();
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO project_consent (project_id, decided_at, decision, model, shown_plan) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (project_id) DO UPDATE SET decided_at = EXCLUDED.decided_at, decision = EXCLUDED.decision, model = EXCLUDED.model, shown_plan = EXCLUDED.shown_plan', [c.projectId, c.decidedAt, c.decision, JSON.stringify(c.model), JSON.stringify(c.shownPlan)]);
      await tx.run('DELETE FROM consent_ask WHERE project_id = $1', [c.projectId]);
    });
  }

  async ask(projectId: string): Promise<void> {
    const db = await this.db();
    await db.run('INSERT INTO consent_ask (project_id, asked_at) SELECT $1::text, $2::text WHERE NOT EXISTS (SELECT 1 FROM project_consent WHERE project_id = $1) ON CONFLICT (project_id) DO NOTHING', [projectId, new Date().toISOString()]);
  }

  async asked(): Promise<{ projectId: string; askedAt: string }[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<{ project_id: string; asked_at: string }>('SELECT project_id, asked_at FROM consent_ask ORDER BY asked_at')).map((r) => ({ projectId: r.project_id, askedAt: r.asked_at }));
  }

  async forget(projectId: string): Promise<void> {
    if (!this.databases.exists()) return;
    const db = await this.db();
    for (const table of ['project_consent', 'consent_ask', 'background_input', 'background_digest']) await db.run(`DELETE FROM ${table} WHERE project_id = $1`, [projectId]);
  }

  async inputHash(projectId: string): Promise<string | null> {
    if (!this.databases.exists()) return null;
    return (await (await this.db()).query<{ hash: string }>('SELECT hash FROM background_input WHERE project_id = $1', [projectId]))[0]?.hash ?? null;
  }

  async saveInputHash(projectId: string, hash: string): Promise<void> {
    await (await this.db()).run('INSERT INTO background_input (project_id, hash) VALUES ($1, $2) ON CONFLICT (project_id) DO UPDATE SET hash = EXCLUDED.hash', [projectId, hash]);
  }

  // Model work outside a workflow run (the memory proposer) reserves its spend here, under the same cap.
  async charge(projectId: string | null, kind: string, usd: number): Promise<void> {
    await (await this.db()).run('INSERT INTO background_charge (id, project_id, kind, usd, at) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), projectId, kind, usd, new Date().toISOString()]);
  }

  async chargedSince(since: string, projectId?: string): Promise<number> {
    if (!this.databases.exists()) return 0;
    const rows = projectId
      ? await (await this.db()).query<{ usd: number | null }>('SELECT sum(usd) AS usd FROM background_charge WHERE at >= $1 AND project_id = $2', [since, projectId])
      : await (await this.db()).query<{ usd: number | null }>('SELECT sum(usd) AS usd FROM background_charge WHERE at >= $1', [since]);
    return Number(rows[0]?.usd ?? 0);
  }

  async digestAt(projectId: string): Promise<string | null> {
    if (!this.databases.exists()) return null;
    return (await (await this.db()).query<{ at: string }>('SELECT at FROM background_digest WHERE project_id = $1', [projectId]))[0]?.at ?? null;
  }

  async saveDigestAt(projectId: string, at: string): Promise<void> {
    await (await this.db()).run('INSERT INTO background_digest (project_id, at) VALUES ($1, $2) ON CONFLICT (project_id) DO UPDATE SET at = EXCLUDED.at', [projectId, at]);
  }
}
