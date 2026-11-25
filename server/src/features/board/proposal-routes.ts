import { Hono } from 'hono';
import { PROPOSAL_STATES, type BoardProposal, type ProposalState } from '../../../../contracts/board-proposals.ts';
import type { InboxItem } from '../../../../contracts/inbox.ts';
import type { Audit } from '../../shared/audit.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { Scope } from '../access/index.ts';
import { ProposalDecider } from './decide.ts';
import type { Board } from './service.ts';

const PERSON = { kind: 'person' } as const;
const KIND_TITLE: Record<BoardProposal['kind'], string> = {
  'write-card': 'ERZA wrote up a card', breakdown: 'ERZA broke a goal into cards', block: 'ERZA thinks a card is stuck',
  'suggest-next': 'ERZA suggests the next card', 'suggest-agent': 'ERZA suggests who should take a card',
};

export function proposalRoutes({ board, config, audit, known, scope }: { board: Board; config: BoardConfig; audit: Audit; known: (projectId: string) => void; scope: Scope }): Hono {
  const app = new Hono();
  const decider = new ProposalDecider(board, board.proposals, config, audit);

  app.get('/api/projects/:id/board/proposals', async (c) => {
    known(c.req.param('id'));
    const state = c.req.query('state');
    if (state && !(PROPOSAL_STATES as readonly string[]).includes(state)) throw new HttpError(`state must be one of ${PROPOSAL_STATES.join(', ')}.`);
    return c.json({ proposals: await board.proposals.list(scope, c.req.param('id'), state as ProposalState | undefined) });
  });

  app.post('/api/projects/:id/board/proposals/:pid/apply', async (c) => {
    known(c.req.param('id'));
    const body = await readBody(c);
    const edited = body && typeof body === 'object' && 'payload' in body ? (body as { payload: unknown }).payload : null;
    return c.json(await decider.apply(scope, c.req.param('id'), c.req.param('pid'), edited ?? null, PERSON));
  });

  app.post('/api/projects/:id/board/proposals/:pid/dismiss', async (c) => {
    known(c.req.param('id'));
    return c.json({ proposal: await decider.dismiss(scope, c.req.param('id'), c.req.param('pid'), PERSON) });
  });

  return app;
}

// Applied from the card that shows the whole payload; block and next fit in the item, so they carry the apply call too.
export async function proposalInboxItems(board: Board, name: (projectId: string) => string | null): Promise<InboxItem[]> {
  return (await board.proposals.openEverywhere()).map((p): InboxItem => {
    const path = (verb: string) => `/api/projects/${encodeURIComponent(p.projectId)}/board/proposals/${encodeURIComponent(p.id)}/${verb}`;
    const inItem = p.kind === 'block' || p.kind === 'suggest-next';
    return {
      id: `board-proposal:${p.id}`, kind: 'proposal', projectId: p.projectId, projectName: name(p.projectId), title: KIND_TITLE[p.kind],
      detail: `${p.reason} Nothing changes until you apply it.`, since: p.createdAt, tone: p.kind === 'block' ? 'warn' : 'neutral',
      open: { label: 'Open board', view: 'work', projectId: p.projectId, focus: `proposal:${p.id}` },
      action: inItem ? { label: 'Apply', done: 'Applied', method: 'POST', path: path('apply'), body: {} } : null,
      dismiss: { label: 'Dismiss', done: 'Dismissed', method: 'POST', path: path('dismiss'), body: {} },
    };
  });
}
