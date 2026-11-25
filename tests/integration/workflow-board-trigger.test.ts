import { describe, expect, it } from 'vitest';
import type { BoardCard, Project, SchedulesResponse } from '../../contracts/api.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { optInTriggers } from '../support/triggers.ts';
import { draftOf, publishApproved, quietDefinition } from '../support/workflow-manifest.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup(singleRun = true) {
  const app = makeApp({ ACC_SCHEDULE_EVENT_DEBOUNCE_MS: '80' });
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Board' } })).body.project;
  const wid = await draftOf(app, { ...quietDefinition(), settings: { projectId: project.id, singleRun } }, 'Card loop');
  await publishApproved(app, wid);
  const env = scheduleEnv(app.services);
  const created = (await app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: project.id, title: 'On cards', job: 'workflow', workflowId: wid, event: { name: 'board-card-changed', status: 'todo' } } })).body.schedules.at(-1)!;
  await optInTriggers(app, project.id, { changes: true });
  app.services.schedules.store.update(created.id, { trust: { at: new Date().toISOString(), sessionId: 'manual-run' } });
  await app.json(`/api/schedules/${created.id}`, { method: 'PATCH', body: { enabled: true } });
  const runs = async () => (await app.services.workflowRuns.service.list(PERSONAL_SCOPE, 100)).filter((r) => r.workflowId === wid);
  const logged = () => app.services.schedules.store.require(created.id).runs;
  const card = async (title: string, status = 'todo') => (await app.json<{ card: BoardCard }>(`/api/projects/${project.id}/board/cards`, { method: 'POST', body: { title, status } })).body.card;
  app.services.schedules.start(env);
  return { app, project, wid, runs, logged, card, stop: () => app.services.schedules.stop() };
}

describe('AC-40: a schedule started by board changes', () => {
  it('starts the loop once for a burst of cards the person adds, after the quiet time', async () => {
    const c = await setup();
    const before = (await c.runs()).length;
    await c.card('One');
    await c.card('Two');
    await sleep(300);
    c.stop();
    expect((await c.runs()).length).toBe(before + 1);
    expect(c.logged()[0]).toMatchObject({ outcome: 'passed', event: 'board-card-changed' });
  });

  it('a card the app or an agent makes or moves starts nothing', async () => {
    const c = await setup();
    const card = await c.card('Mine', 'backlog');
    await sleep(250);
    const before = (await c.runs()).length;
    const { board } = c.app.services;
    await board.cards.create(PERSONAL_SCOPE, c.project.id, { title: 'By agent', status: 'todo' } as never, { kind: 'agent' });
    await board.cards.lifecycle.settle(PERSONAL_SCOPE, c.project.id, card.id, 'todo', null);
    await board.cards.move(PERSONAL_SCOPE, c.project.id, card.id, { status: 'backlog' }, { kind: 'erza' });
    await board.announce(c.project.id, card.id, 'todo');
    await sleep(300);
    c.stop();
    expect((await c.runs()).length).toBe(before);
  });

  it('a loop without "One run at a time" is skipped when a change would start it', async () => {
    const c = await setup(false);
    const before = (await c.runs()).length;
    await c.card('One');
    await waitFor(async () => c.logged().length > 0);
    c.stop();
    expect((await c.runs()).length).toBe(before);
    expect(c.logged()[0]).toMatchObject({ outcome: 'skipped-off' });
    expect(c.logged()[0].summary).toMatch(/One run at a time/);
  });
});
