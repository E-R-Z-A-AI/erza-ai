import { describe, expect, it } from 'vitest';
import type { AuditRow } from '../../contracts/api.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { boardWorld } from '../support/board.ts';

describe('the audit trail of the board holds ids and counts, never text', () => {
  it('records done, removal and budget changes with the card number and nothing of its words', async () => {
    const w = boardWorld();
    try {
      const secret = 'Rotate the SECRET-TOKEN-9917 before launch';
      const a = await w.add(secret, { description: 'SECRET-NOTE-4421' });
      await w.call(`/cards/${a.id}/comments`, 'POST', { text: 'SECRET-COMMENT-1203' });
      await w.call(`/cards/${a.id}`, 'PATCH', { version: 1, budgetUsd: 2.5 });
      await w.call(`/cards/${a.id}/done`, 'POST', {});
      const b = await w.add('Other');
      await w.call(`/cards/${b.id}`, 'DELETE');
      const rows = w.app.services.audit.snapshot({ area: 'board' }).rows as AuditRow[];
      expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['card budget set', 'card done', 'card removed']));
      expect(rows.every((r) => r.actor === 'person' && r.projectId === w.projectId)).toBe(true);
      expect(JSON.stringify(rows)).not.toMatch(/SECRET|Rotate/);
      expect(rows.find((r) => r.action === 'card done')!.detail).toBe(`card ${a.number}`);
      const activity = await (await w.app.services.databases.store('structured')).query<{ kind: string; text: string | null }>('SELECT kind, text FROM board_activity WHERE card_id = $1', [a.id]);
      expect(activity.filter((r) => r.text !== null).map((r) => r.kind)).toEqual(['comment']);
      expect(await w.app.services.board.cards.get(PERSONAL_SCOPE, w.projectId, a.id)).toMatchObject({ status: 'done', budgetUsd: 2.5 });
    } finally { await w.close(); }
  }, 90_000);
});
