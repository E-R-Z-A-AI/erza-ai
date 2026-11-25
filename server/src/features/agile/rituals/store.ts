import type { Ritual, RitualSettings } from '../../../../../contracts/rituals.ts';
import type { AgileDb } from '../db.ts';

interface Row { last_hash: string | null; last_at: string | null; enabled: boolean | null; hour: number | null; channels: boolean | null; scheduled: boolean }
// A null setting follows the instance default; scheduled: the digest's schedule was created once, so deleting it by hand sticks.
export interface RitualState { lastHash: string | null; lastAt: string | null; enabled: boolean | null; hour: number | null; channels: boolean | null; scheduled: boolean }
export type ReportKind = 'review' | 'retro';

export class RitualStore {
  private readonly db: AgileDb;
  constructor(db: AgileDb) { this.db = db; }

  async state(projectId: string, ritual: Ritual): Promise<RitualState> {
    const r = (await (await this.db.open()).query<Row>('SELECT last_hash, last_at, enabled, hour, channels, scheduled FROM agile_ritual_state WHERE project_id = $1 AND ritual = $2', [projectId, ritual]))[0];
    return r ? { lastHash: r.last_hash, lastAt: r.last_at, enabled: r.enabled, hour: r.hour, channels: r.channels, scheduled: r.scheduled } : { lastHash: null, lastAt: null, enabled: null, hour: null, channels: null, scheduled: false };
  }

  async markPosted(projectId: string, ritual: Ritual, hash: string, at: string): Promise<void> {
    await (await this.db.open()).run(
      'INSERT INTO agile_ritual_state (project_id, ritual, last_hash, last_at) VALUES ($1, $2, $3, $4) ON CONFLICT (project_id, ritual) DO UPDATE SET last_hash = $3, last_at = $4', [projectId, ritual, hash, at]);
  }

  async markScheduled(projectId: string): Promise<void> {
    await (await this.db.open()).run('INSERT INTO agile_ritual_state (project_id, ritual, scheduled) VALUES ($1, $2, TRUE) ON CONFLICT (project_id, ritual) DO UPDATE SET scheduled = TRUE', [projectId, 'digest']);
  }

  async save(projectId: string, s: RitualSettings): Promise<void> {
    const db = await this.db.open();
    const put = (ritual: Ritual, enabled: boolean, hour: number | null, channels: boolean | null) => db.run(
      'INSERT INTO agile_ritual_state (project_id, ritual, enabled, hour, channels) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (project_id, ritual) DO UPDATE SET enabled = $3, hour = $4, channels = $5', [projectId, ritual, enabled, hour, channels]);
    await put('digest', s.digest.enabled, s.digest.hour, s.digest.channels);
    await put('review', s.review.enabled, null, null);
    await put('retro', s.retro.enabled, null, null);
  }

  // True only for the call that stored it, so a replayed event posts nothing.
  async keep(iterationId: string, projectId: string, kind: ReportKind, json: unknown, at: string): Promise<boolean> {
    return (await (await this.db.open()).run(
      'INSERT INTO agile_iteration_report (iteration_id, kind, project_id, json, at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (iteration_id, kind) DO NOTHING', [iterationId, kind, projectId, JSON.stringify(json), at])).changes === 1;
  }

  async kept<T>(iterationId: string, kind: ReportKind): Promise<T | null> {
    const r = (await (await this.db.open()).query<{ json: string }>('SELECT json FROM agile_iteration_report WHERE iteration_id = $1 AND kind = $2', [iterationId, kind]))[0];
    return r ? JSON.parse(r.json) as T : null;
  }
}
