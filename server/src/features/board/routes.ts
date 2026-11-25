import { Hono } from 'hono';
import { CARD_STATUSES, KIT_EDITABLE_STATES, type BoardCardDetail, type CardStatus, type KitSpecGap, type NeedsFirstResponse } from '../../../../contracts/board.ts';
import type { Audit } from '../../shared/audit.ts';
import type { AgileConfig } from '../../shared/config/agile.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import { KitAuto } from './kit-auto.ts';
import { KitImport } from './kit-import.ts';
import { kitRoutes } from './kit-routes.ts';
import { isCardBranch, type CardStarts } from './start.ts';
import { startRoutes } from './start-routes.ts';
import { kitLinkOf, type KitSource } from './kit.ts';
import { needsFirst } from './needs-first.ts';
import { proposalRoutes } from './proposal-routes.ts';
import { reviewRoutes } from './review-routes.ts';
import { smartRoutes, type SmartRouteDeps } from './smart-routes.ts';
import { cardSchemas, parseQuery } from './schema.ts';
import type { Board } from './service.ts';

export interface BoardRouteDeps {
  board: Board;
  config: BoardConfig & Pick<AgileConfig, 'agileDoneWhenChars'>;
  audit: Audit;
  kit: KitSource;
  // Throws the 404 the API answers with for a project that is not registered.
  known: (projectId: string) => void;
  // Throws when a linked spec path is not a Markdown file inside the project.
  checkSpec: (projectId: string, file: string) => void;
  // The letters the project's card numbers carry, such as NOVA.
  prefix: (projectId: string) => string;
  starts: CardStarts;
  kitGeneration: (projectId: string) => number | null;
  specGaps: (projectId: string) => KitSpecGap[];
  smart?: Pick<SmartRouteDeps, 'smart' | 'stepProblem'>;
}

const PERSON = { kind: 'person' } as const;

export function boardRoutes({ board, config, audit, kit, known, checkSpec, prefix, starts, kitGeneration, specGaps, smart }: BoardRouteDeps): Hono {
  const app = new Hono();
  const schemas = cardSchemas(config);
  const { cards } = board;
  const note = (projectId: string, action: string, detail: string, outcome: string) => audit({ actor: 'person', area: 'board', action, projectId, detail, outcome });
  const auto = new KitAuto({ board, scope: PERSONAL_SCOPE, config, kit, imports: new KitImport(board.cards, board.db, kit, config), generation: kitGeneration });
  app.route('/', kitRoutes({ board, config, kit, known, auto, specGaps }));
  app.route('/', startRoutes({ starts, config, known, note }));
  app.route('/', reviewRoutes({ board, config, audit, known, prefix }));
  app.route('/', proposalRoutes({ board, config, audit, known, scope: PERSONAL_SCOPE }));
  if (smart) app.route('/', smartRoutes({ board, config, known, scope: PERSONAL_SCOPE, ...smart }));
  const must = async (projectId: string, id: string) => {
    known(projectId);
    const card = await cards.get(PERSONAL_SCOPE, projectId, id);
    if (!card) throw new HttpError('No such card in this project.', 404);
    return card;
  };

  app.get('/api/projects/:id/board/cards', async (c) => {
    known(c.req.param('id'));
    await auto.sync(c.req.param('id'));
    const list = await cards.list(PERSONAL_SCOPE, c.req.param('id'), parseQuery(c.req.query(), config));
    const reason = await board.db.reason(c.req.param('id'));
    const states = list.cards.some((card) => card.links.task) ? new Map(kit.list(c.req.param('id')).map((t) => [t.ref, t.state])) : null;
    const cardsOut = states ? list.cards.map((card) => (card.links.task ? { ...card, kitState: states.get(card.links.task) ?? null } : card)) : list.cards;
    return c.json({ ...list, cards: cardsOut, ...(reason ? { notice: reason } : {}) });
  });

  app.post('/api/projects/:id/board/cards', async (c) => {
    known(c.req.param('id'));
    const input = schemas.newCard(await readBody(c));
    if (input.links?.spec) checkSpec(c.req.param('id'), input.links.spec);
    const card = await cards.create(PERSONAL_SCOPE, c.req.param('id'), input, PERSON);
    return c.json({ card }, 201);
  });

  app.get('/api/projects/:id/board/cards/:cid', async (c) => {
    const projectId = c.req.param('id');
    const card = await must(projectId, c.req.param('cid'));
    const page = await board.activity.page(card.id, null, config.boardActivityPage);
    const parent = card.parentId && isCardBranch(config, card.links.branch) ? await cards.get(PERSONAL_SCOPE, projectId, card.parentId) : null;
    const detail: BoardCardDetail = {
      prBase: parent?.links.branch ?? null, card, kit: kitLinkOf(kit, card), activity: page.items, activityNext: page.next, runs: await board.runs.runs(card.id),
      subtasks: (await cards.list(PERSONAL_SCOPE, projectId, { parent: card.id, sort: 'position', limit: config.boardPage })).cards,
      blockers: await cards.detailRows(PERSONAL_SCOPE, projectId, card.blockedBy),
    };
    return c.json(detail);
  });

  app.patch('/api/projects/:id/board/cards/:cid', async (c) => {
    const { id: projectId, cid } = c.req.param();
    const before = await must(projectId, cid);
    const patch = schemas.patch(await readBody(c));
    if (patch.links?.spec) checkSpec(projectId, patch.links.spec);
    const card = await cards.update(PERSONAL_SCOPE, projectId, cid, patch, PERSON);
    if (patch.budgetUsd !== undefined && patch.budgetUsd !== before.budgetUsd) note(projectId, 'card budget set', `card ${card.number}`, patch.budgetUsd === null ? 'cleared' : 'set');
    return c.json({ card });
  });

  app.delete('/api/projects/:id/board/cards/:cid', async (c) => {
    const { id: projectId, cid } = c.req.param();
    const card = await must(projectId, cid);
    await cards.remove(PERSONAL_SCOPE, projectId, cid);
    note(projectId, 'card removed', `card ${card.number}`, 'removed');
    return c.json({ removed: true });
  });

  app.post('/api/projects/:id/board/cards/:cid/move', async (c) => {
    const { id: projectId, cid } = c.req.param();
    await must(projectId, cid);
    const b = await readBody(c);
    if (!(CARD_STATUSES as readonly unknown[]).includes(b.status)) throw new HttpError(`status must be one of ${CARD_STATUSES.join(', ')}.`);
    if (b.beforeId !== undefined && typeof b.beforeId !== 'string') throw new HttpError('beforeId must be a card id.');
    return c.json({ card: await cards.move(PERSONAL_SCOPE, projectId, cid, { status: b.status as CardStatus, ...(b.beforeId ? { beforeId: b.beforeId } : {}) }, PERSON) });
  });

  app.post('/api/projects/:id/board/cards/:cid/comments', async (c) => {
    const { id: projectId, cid } = c.req.param();
    const card = await must(projectId, cid);
    const text = (await readBody(c)).text;
    if (typeof text !== 'string' || !text.trim()) throw new HttpError('Write the comment first.');
    if (text.length > config.boardCommentChars) throw new HttpError(`A comment holds at most ${config.boardCommentChars} characters.`);
    const held = await board.activity.comments(cid);
    if (held >= config.boardCommentsMax) throw new HttpError(`A card holds at most ${config.boardCommentsMax} comments.`, 409);
    const activity = await board.activity.add(cid, PERSON, 'comment', text.trim());
    note(projectId, 'card commented', `card ${card.number}, comment ${held + 1}`, 'commented');
    await board.announce(projectId, cid, card.status);
    return c.json({ activity }, 201);
  });

  app.post('/api/projects/:id/board/cards/:cid/needs-first', async (c) => {
    const { id: projectId, cid } = c.req.param();
    await must(projectId, cid);
    const b = await readBody(c);
    const cardId = typeof b.cardId === 'string' && b.cardId ? b.cardId : undefined;
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (!cardId === !title) throw new HttpError('Pick a card, or type the title of a new one.');
    if (title.length > config.boardTitleChars) throw new HttpError(`A title holds at most ${config.boardTitleChars} characters.`);
    const made = await needsFirst(cards, board.db, config, PERSONAL_SCOPE, projectId, cid, cardId ? { cardId } : { title }, PERSON);
    note(projectId, 'card needs another first', `card ${made.card.number} waits for card ${made.blocker.number}`, 'linked');
    await board.announce(projectId, cid, made.card.status);
    if (!cardId) await board.announce(projectId, made.blocker.id, made.blocker.status);
    const state = kitLinkOf(kit, made.card)?.task?.state;
    return c.json({ ...made, kitUntouched: state !== undefined && KIT_EDITABLE_STATES.includes(state) } satisfies NeedsFirstResponse);
  });

  return app;
}
