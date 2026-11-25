import { Hono } from 'hono';
import { WORK_STATUSES, type BoardCard, type Project, type WorkStatus } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import type { Board } from './service.ts';
import { splitText } from './text.ts';

export interface LegacyRouteDeps {
  board: Board;
  config: BoardConfig;
  audit: Audit;
  // The project as the screens read it, saved items included; throws the 404 for an unknown one.
  view: (projectId: string) => Project;
}

const PERSON = { kind: 'person' } as const;

// The routes of the saved items, kept for the screens and callers that still use them; each one is a card call underneath.
export function legacyItemRoutes({ board, config, audit, view }: LegacyRouteDeps): Hono {
  const app = new Hono();
  const { cards } = board;
  const text = (value: unknown): string => {
    if (typeof value !== 'string') throw new HttpError('text must be text.');
    return value.trim();
  };

  app.post('/api/projects/:id/items', async (c) => {
    const projectId = c.req.param('id');
    view(projectId);
    const value = text((await readBody(c)).text ?? '');
    if (!value) throw new HttpError('Write the item first.');
    await cards.create(PERSONAL_SCOPE, projectId, splitText(value, config), PERSON);
    return c.json({ project: view(projectId) }, 201);
  });

  const to = async (projectId: string, card: BoardCard, status: WorkStatus): Promise<BoardCard> => {
    if (status === 'done') {
      const done = await cards.markDone(PERSONAL_SCOPE, projectId, card.id, PERSON);
      audit({ actor: 'person', area: 'board', action: 'card done', projectId, detail: `card ${done.number}`, outcome: 'done' });
      return done;
    }
    if (status === 'todo' || status === 'backlog') return cards.move(PERSONAL_SCOPE, projectId, card.id, { status }, PERSON);
    return cards.settle(PERSONAL_SCOPE, projectId, card.id, status, null);
  };

  app.patch('/api/projects/:id/items/:item', async (c) => {
    const { id: projectId, item } = c.req.param();
    view(projectId);
    let card = await cards.get(PERSONAL_SCOPE, projectId, item);
    if (!card) throw new HttpError('No such item in this project.', 404);
    const patch = await readBody(c);
    if (patch.done !== undefined) {
      if (typeof patch.done !== 'boolean') throw new HttpError('done must be true or false.');
      card = patch.done ? await to(projectId, card, 'done') : card.status === 'done' ? await to(projectId, card, 'todo') : card;
    }
    if (patch.status !== undefined) {
      if (!(WORK_STATUSES as readonly unknown[]).includes(patch.status)) throw new HttpError(`status must be one of ${WORK_STATUSES.join(', ')}.`);
      card = await to(projectId, card, patch.status as WorkStatus);
    }
    if (patch.session !== undefined) {
      if (typeof patch.session !== 'string' || !patch.session) throw new HttpError('session must be a session id.');
      card = await board.attach(projectId, card.id, patch.session, null);
    }
    if (patch.text !== undefined) {
      const value = text(patch.text);
      if (!value) throw new HttpError('An item needs text.');
      await cards.update(PERSONAL_SCOPE, projectId, card.id, { ...splitText(value, config), version: card.version }, PERSON);
    }
    return c.json({ project: view(projectId) });
  });

  app.delete('/api/projects/:id/items/:item', async (c) => {
    const { id: projectId, item } = c.req.param();
    view(projectId);
    const card = await cards.get(PERSONAL_SCOPE, projectId, item);
    if (!card) throw new HttpError('No such item in this project.', 404);
    await cards.remove(PERSONAL_SCOPE, projectId, item);
    audit({ actor: 'person', area: 'board', action: 'card removed', projectId, detail: `card ${card.number}`, outcome: 'removed' });
    return c.json({ project: view(projectId) });
  });

  return app;
}
