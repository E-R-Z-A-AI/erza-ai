import type { Mapping } from '../../../../../contracts/exchange.ts';
import type { Database } from '../../../shared/infrastructure/database/index.ts';
import type { AgileDb } from '../db.ts';

export interface External { cardId: string; extId: string; url: string | null; source: string | null }
interface ExternalRow { card_id: string; ext_id: string; url: string | null; source: string | null }
const toExternal = (r: ExternalRow): External => ({ cardId: r.card_id, extId: r.ext_id, url: r.url, source: r.source });

export class ExchangeStore {
  private readonly db: AgileDb;
  constructor(db: AgileDb) { this.db = db; }

  async savePreview(id: string, projectId: string, json: string, createdAt: string, expiresAt: string): Promise<void> {
    await (await this.db.open()).run('INSERT INTO import_preview (id, project_id, json, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)', [id, projectId, json, createdAt, expiresAt]);
  }

  async purge(now: string): Promise<void> {
    const db = await this.db.open();
    if ((await db.query('SELECT 1 FROM import_preview WHERE expires_at <= $1 LIMIT 1', [now])).length === 0) return;
    await db.run('DELETE FROM import_preview WHERE expires_at <= $1', [now]);
  }

  async takePreview(tx: Database, id: string, projectId: string, now: string): Promise<string | null> {
    const r = (await tx.query<{ json: string }>('DELETE FROM import_preview WHERE id = $1 AND project_id = $2 AND expires_at > $3 RETURNING json', [id, projectId, now]))[0];
    return r?.json ?? null;
  }

  async mappings(projectId: string): Promise<Mapping[]> {
    return (await (await this.db.open()).query<{ json: string }>('SELECT json FROM agile_mapping WHERE project_id = $1 ORDER BY name', [projectId])).map((r) => JSON.parse(r.json) as Mapping);
  }

  async putMapping(projectId: string, m: Mapping, max: number): Promise<boolean> {
    const db = await this.db.open();
    return db.transaction(async (tx) => {
      const held = Number((await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM agile_mapping WHERE project_id = $1 AND name <> $2', [projectId, m.name]))[0].n);
      if (held >= max) return false;
      await tx.run('INSERT INTO agile_mapping (project_id, name, json) VALUES ($1, $2, $3) ON CONFLICT (project_id, name) DO UPDATE SET json = $3', [projectId, m.name, JSON.stringify(m)]);
      return true;
    });
  }

  async externals(projectId: string): Promise<Map<string, External>> {
    return new Map((await (await this.db.open()).query<ExternalRow>('SELECT * FROM agile_external WHERE project_id = $1', [projectId])).map((r) => [r.ext_id, toExternal(r)]));
  }

  async externalsOf(cardIds: string[]): Promise<Map<string, External>> {
    if (!cardIds.length) return new Map();
    return new Map((await (await this.db.open()).query<ExternalRow>('SELECT * FROM agile_external WHERE card_id = ANY($1::text[])', [cardIds])).map((r) => [r.card_id, toExternal(r)]));
  }

  async link(tx: Database, projectId: string, cardId: string, e: { id: string; url: string | null; source: string | null }): Promise<void> {
    await tx.run('DELETE FROM agile_external WHERE project_id = $1 AND ext_id = $2 AND card_id NOT IN (SELECT id FROM board_card WHERE project_id = $1)', [projectId, e.id]);
    await tx.run('INSERT INTO agile_external (card_id, project_id, ext_id, url, source) VALUES ($1, $2, $3, $4, $5)', [cardId, projectId, e.id, e.url, e.source]);
  }

  async estimate(tx: Database, projectId: string, cardId: string, usd: number, at: string): Promise<void> {
    await tx.run('INSERT INTO card_estimate (card_id, project_id, usd, minutes, review_rounds, made_by, basis, confidence, at) VALUES ($1, $2, $3, NULL, 1, $4, $5, $6, $7) ON CONFLICT (card_id) DO UPDATE SET usd = $3, at = $7', [cardId, projectId, usd, 'person', 'Imported from a file.', 'low', at]);
  }
}
