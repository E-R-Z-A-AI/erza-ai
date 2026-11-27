import { Hono } from 'hono';
import { KIT_REF, KIT_SCOPE, type KitCardResponse, type KitScopeResponse, type KitSpecGap, type KitSuggestions } from '../../../../contracts/board.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import type { KitAuto } from './kit-auto.ts';
import { KitImport, scopeOf, scopeTitle } from './kit-import.ts';
import { linkedRefs, type KitSource } from './kit.ts';
import type { Board } from './service.ts';

const PERSON = { kind: 'person' } as const;

export function kitRoutes({ board, config, kit, known, auto, specGaps }: { board: Board; config: BoardConfig; kit: KitSource; known: (projectId: string) => void; auto: KitAuto; specGaps: (projectId: string) => KitSpecGap[] }): Hono {
  const app = new Hono();
  const imports = new KitImport(board.cards, board.db, kit, config);

  app.get('/api/projects/:id/board/kit/suggestions', async (c) => {
    const projectId = c.req.param('id');
    known(projectId);
    await auto.sync(projectId);
    const held = await linkedRefs(await board.db.open(), projectId);
    return c.json({ tasks: kit.list(projectId).filter((t) => !held.has(t.ref)), specs: specGaps(projectId) } satisfies KitSuggestions);
  });

  app.post('/api/projects/:id/board/kit/cards', async (c) => {
    const projectId = c.req.param('id');
    known(projectId);
    const ref = (await readBody(c)).ref;
    if (typeof ref !== 'string' || ref.length > config.boardLinkChars || !KIT_REF.test(ref)) throw new HttpError('ref must look like S-001/T-001.');
    const task = kit.find(projectId, ref);
    if (!task) throw new HttpError('No such kit task in this project.', 404);
    if ((await linkedRefs(await board.db.open(), projectId)).has(ref)) throw new HttpError('A card is already linked to that task.', 409);
    const made = await imports.add(PERSONAL_SCOPE, projectId, [task], null, PERSON);
    if (!made.cards.length) throw new HttpError('A card is already linked to that task.', 409);
    await board.announce(projectId, made.cards[0].id, made.cards[0].status);
    return c.json({ card: made.cards[0], skipped: made.skipped } satisfies KitCardResponse, 201);
  });

  app.post('/api/projects/:id/board/kit/scopes', async (c) => {
    const projectId = c.req.param('id');
    known(projectId);
    const scope = (await readBody(c)).scope;
    if (typeof scope !== 'string' || !KIT_SCOPE.test(scope)) throw new HttpError('scope must look like S-001.');
    const inScope = kit.list(projectId).filter((t) => scopeOf(t.ref) === scope);
    if (!inScope.length) throw new HttpError('No such scope in this project.', 404);
    const held = await linkedRefs(await board.db.open(), projectId);
    const tasks = inScope.filter((t) => !held.has(t.ref));
    if (!tasks.length) throw new HttpError('Every task of that scope already has a card.', 409);
    const made = await imports.add(PERSONAL_SCOPE, projectId, tasks, scopeTitle(scope, tasks[0].contract), PERSON);
    if (!made.cards.length) throw new HttpError('Every task of that scope already has a card.', 409);
    for (const card of [made.parent!, ...made.cards]) await board.announce(projectId, card.id, card.status);
    return c.json({ parent: made.parent!, cards: made.cards, skipped: made.skipped } satisfies KitScopeResponse, 201);
  });

  return app;
}
