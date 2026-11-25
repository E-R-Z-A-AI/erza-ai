import { Hono } from 'hono';
import type { GateResponse } from '../../../../contracts/agile.ts';
import type { Audit } from '../../shared/audit.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import type { Board } from './service.ts';

const PERSON = { kind: 'person' } as const;

// Approve is the person's step; the gate says whether it is ready, needs a reason, or is refused.
export function reviewRoutes({ board, config, audit, known, prefix }: { board: Board; config: BoardConfig; audit: Audit; known: (projectId: string) => void; prefix: (projectId: string) => string }): Hono {
  const app = new Hono();
  const { cards, gates } = board;
  const note = (projectId: string, area: 'board' | 'agile', action: string, detail: string, outcome: string) => audit({ actor: 'person', area, action, projectId, detail, outcome });
  const card = async (projectId: string, id: string) => {
    known(projectId);
    const found = await cards.get(PERSONAL_SCOPE, projectId, id);
    if (!found) throw new HttpError('No such card in this project.', 404);
    return found;
  };

  app.get('/api/projects/:id/board/cards/:cid/gate', async (c) => {
    const { id, cid } = c.req.param();
    await card(id, cid);
    return c.json({ gate: await gates.build(id, cid) } satisfies GateResponse);
  });

  app.post('/api/projects/:id/board/cards/:cid/check', async (c) => {
    const { id, cid } = c.req.param();
    const found = await card(id, cid);
    if (!found.doneWhen) throw new HttpError('This card has no done-when line to check.');
    return c.json({ gate: await gates.check(id, cid) } satisfies GateResponse);
  });

  const approve = async (projectId: string, cid: string, anyway: { reason?: unknown } | undefined) => {
    const before = await card(projectId, cid);
    const gate = await gates.build(projectId, cid);
    if (gate.state === 'blocked') throw new HttpError(`This card cannot be approved: ${gate.reasons.filter((r) => !r.overridable).map((r) => r.text).join(' ')}`, 409, 'gate-blocked');
    const reason = typeof anyway?.reason === 'string' ? anyway.reason.trim() : '';
    if (gate.state === 'needs-attention') {
      if (!reason) throw new HttpError('Say why you are approving it anyway.', 400, 'needs-reason');
      if (reason.length > config.boardCommentChars) throw new HttpError(`A reason holds at most ${config.boardCommentChars} characters.`);
      await board.activity.add(cid, PERSON, 'review', null, { anyway: true, reason });
      note(projectId, 'agile', 'approved anyway', `card ${before.number}: ${reason}`, 'approved');
    }
    const done = await cards.markDone(PERSONAL_SCOPE, projectId, cid, PERSON, `${prefix(projectId)}-${before.number}`);
    note(projectId, 'board', 'card done', `card ${done.number}`, 'done');
    return { card: done, gate };
  };

  app.post('/api/projects/:id/board/cards/:cid/review/approve', async (c) => {
    const { id: projectId, cid } = c.req.param();
    if ((await card(projectId, cid)).status !== 'in_review') throw new HttpError('Only a card in review can be approved.', 409);
    return c.json(await approve(projectId, cid, (await readBody(c)).anyway as { reason?: unknown } | undefined));
  });

  // Every person path that completes a card in review goes through the gate; other cards and epics are the person's own call.
  app.post('/api/projects/:id/board/cards/:cid/done', async (c) => {
    const { id: projectId, cid } = c.req.param();
    const before = await card(projectId, cid);
    const body = await readBody(c);
    if (before.status === 'in_review') return c.json(await approve(projectId, cid, body.anyway as { reason?: unknown } | undefined));
    if (before.kind === 'epic') {
      const open = ((await board.reader.rollupInputs(projectId, cid))?.children ?? []).filter((k) => k.status !== 'done').length;
      if (open && body.confirmOpen !== true) throw new HttpError(`${open} card${open === 1 ? ' is' : 's are'} still open. Close the big job anyway?`, 409, 'open-children');
      if (open) note(projectId, 'agile', 'epic closed with open cards', `card ${before.number}: ${open} open`, 'done');
    }
    const done = await cards.markDone(PERSONAL_SCOPE, projectId, cid, PERSON, `${prefix(projectId)}-${before.number}`);
    note(projectId, 'board', 'card done', `card ${done.number}`, 'done');
    return c.json({ card: done });
  });

  app.put('/api/projects/:id/board/cards/:cid/criteria/:crid/waive', async (c) => {
    const { id: projectId, cid, crid } = c.req.param();
    await card(projectId, cid);
    const reason = String((await readBody(c)).reason ?? '').trim();
    if (!reason) throw new HttpError('Say why this criterion is set aside.');
    if (reason.length > config.boardCommentChars) throw new HttpError(`A reason holds at most ${config.boardCommentChars} characters.`);
    const updated = await cards.waive(PERSONAL_SCOPE, projectId, cid, crid, reason, PERSON);
    note(projectId, 'agile', 'criterion waived', `card ${updated.number}: ${reason}`, 'waived');
    return c.json({ card: updated });
  });

  return app;
}
