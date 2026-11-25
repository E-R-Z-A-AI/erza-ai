import type { CardEstimate } from '../../../../../contracts/estimate.ts';
import type { AgileDb } from '../db.ts';

interface Row { card_id: string; usd: number; minutes: number | null; review_rounds: number; made_by: CardEstimate['by']; basis: string; confidence: CardEstimate['confidence']; at: string }
const toEstimate = (r: Row): CardEstimate => ({ cardId: r.card_id, usd: r.usd, minutes: r.minutes, reviewRounds: r.review_rounds, by: r.made_by, basis: r.basis, confidence: r.confidence, at: r.at });

export class EstimateStore {
  private readonly db: AgileDb;
  constructor(db: AgileDb) { this.db = db; }

  async get(cardId: string): Promise<CardEstimate | null> {
    const r = (await (await this.db.open()).query<Row>('SELECT * FROM card_estimate WHERE card_id = $1', [cardId]))[0];
    return r ? toEstimate(r) : null;
  }

  async forProject(projectId: string): Promise<Map<string, CardEstimate>> {
    return new Map((await (await this.db.open()).query<Row>('SELECT * FROM card_estimate WHERE project_id = $1', [projectId])).map((r) => [r.card_id, toEstimate(r)]));
  }

  async put(projectId: string, e: CardEstimate): Promise<void> {
    await (await this.db.open()).run(
      `INSERT INTO card_estimate (card_id, project_id, usd, minutes, review_rounds, made_by, basis, confidence, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (card_id) DO UPDATE SET usd = $3, minutes = $4, review_rounds = $5, made_by = $6, basis = $7, confidence = $8, at = $9`,
      [e.cardId, projectId, e.usd, e.minutes, e.reviewRounds, e.by, e.basis, e.confidence, e.at]);
  }
}
