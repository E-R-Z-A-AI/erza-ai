import type { DoneGate } from '../../../../contracts/agile.ts';
import type { BoardDb } from './db.ts';

// What the gate showed the person for a session, kept so a review can be read as it was seen. The decision is the agile feature's.
export interface GatePort {
  build(projectId: string, cardId: string): Promise<DoneGate>;
  check(projectId: string, cardId: string): Promise<DoneGate>;
}

export class Gates {
  private readonly db: BoardDb;
  private port: GatePort | null = null;
  constructor(db: BoardDb) { this.db = db; }

  attach(port: GatePort): void { this.port = port; }

  private need(): GatePort {
    if (!this.port) throw new Error('The done gate is not connected.');
    return this.port;
  }

  async save(g: DoneGate): Promise<DoneGate> {
    await (await this.db.open()).run(
      `INSERT INTO board_gate (card_id, session_id, state, reasons, checker, built_at) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
       ON CONFLICT (card_id, session_id) DO UPDATE SET state = $3, reasons = $4::jsonb, checker = $5::jsonb, built_at = $6`,
      [g.cardId, g.sessionId ?? '', g.state, JSON.stringify(g.reasons), g.checker ? JSON.stringify(g.checker) : null, g.builtAt]);
    return g;
  }

  async build(projectId: string, cardId: string): Promise<DoneGate> { return this.save(await this.need().build(projectId, cardId)); }
  async check(projectId: string, cardId: string): Promise<DoneGate> { return this.save(await this.need().check(projectId, cardId)); }
}
