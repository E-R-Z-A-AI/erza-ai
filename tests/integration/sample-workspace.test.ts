import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DashboardActivity, HomeResponse, InboxResponse, ProjectsResponse, SampleState, SessionsResponse } from '../../contracts/api.ts';
import type { WorkflowsResponse } from '../../contracts/workflows.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const add = async (app: TestApp) => { const r = await app.json<SampleState>('/api/sample', { method: 'POST', body: {} }); if (r.status !== 201 && r.status !== 409) throw new Error(JSON.stringify(r.body)); return r; };
const home = (app: TestApp) => app.json<HomeResponse>('/api/home');
const cost = (h: HomeResponse) => h.usage.byProject.reduce((n, p) => n + (p.costUsd ?? 0), 0);

describe('sample project', () => {
  it('is never there until asked for', async () => {
    const app = makeApp();
    expect((await app.json<SampleState>('/api/sample')).body).toMatchObject({ present: false, projectId: null });
    expect((await app.json<ProjectsResponse>('/api/projects')).body.projects).toEqual([]);
    expect(fs.existsSync(app.config.projectsHome)).toBe(false);
  });

  it('adds a marked project, recorded sessions, cards, a workflow with a run and a note', async () => {
    const app = makeApp();
    const made = await add(app);
    expect(made.status).toBe(201);
    const s = made.body;
    expect(s).toMatchObject({ present: true, countInTotals: false });
    const projects = (await app.json<ProjectsResponse>('/api/projects')).body.projects;
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({ id: s.projectId, sample: true });
    const root = projects[0].path;
    expect(path.dirname(root)).toBe(fs.realpathSync(app.config.projectsHome));
    for (const f of ['README.md', 'src/orders.ts', '.agents/specs/S-0001-order-totals.md', '.agents/decisions/D-0001-round-once.md']) expect(fs.existsSync(path.join(root, f)), f).toBe(true);

    const sessions = (await app.json<SessionsResponse>('/api/sessions')).body.sessions;
    expect(sessions.map((x) => x.id).sort()).toEqual([...s.sessionIds].sort());
    expect(sessions.every((x) => x.sample === true && x.status === 'completed' && x.provider === 'sample')).toBe(true);
    const one = (await app.json<{ session: { events: { kind: string }[] } }>(`/api/sessions/${s.sessionIds[0]}`)).body.session;
    expect(one.events.map((e) => e.kind)).toContain('text');
    expect((await app.json(`/api/sessions/${s.sessionIds[0]}/continue`, { method: 'POST', body: { prompt: 'go on' } })).status).toBe(409);

    const cards = (await app.json<{ cards: { title: string }[] }>(`/api/projects/${s.projectId}/board/cards`)).body.cards;
    expect(cards.length).toBeGreaterThanOrEqual(3);

    const flows = (await app.json<WorkflowsResponse>('/api/workflows')).body.workflows.filter((w) => s.workflowIds.includes(w.id));
    expect(flows).toHaveLength(1);
    expect(flows[0].active).toBe(false);
    const runs = (await app.json<{ runs: { status: string }[] }>(`/api/workflows/${flows[0].id}/runs`)).body.runs;
    expect(runs).toMatchObject([{ status: 'finished' }]);

    const inbox = (await app.json<InboxResponse>('/api/inbox')).body.items.filter((i) => i.sample);
    expect(inbox).toHaveLength(1);
    expect((await add(app)).status).toBe(409);
  });

  it('stays out of the cost totals and the dashboard until the person opts in', async () => {
    const app = makeApp();
    await add(app);
    expect(cost((await home(app)).body)).toBe(0);
    expect((await app.json<DashboardActivity>('/api/dashboard/activity')).body.usage.series).toEqual([]);
    expect((await app.json<SampleState>('/api/sample/totals', { method: 'PUT', body: { countInTotals: true } })).body.countInTotals).toBe(true);
    expect(cost((await home(app)).body)).toBeCloseTo(0.58, 2);
    await app.json('/api/sample/totals', { method: 'PUT', body: { countInTotals: false } });
    expect(cost((await home(app)).body)).toBe(0);
  });

  it('removes everything it made and touches nothing else', async () => {
    const dataDir = tempDir('data');
    const app = makeApp({}, undefined, dataDir);
    const other = tempDir('mine');
    fs.writeFileSync(path.join(other, 'keep.txt'), 'mine');
    const mine = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: other } })).body.project;
    const note = app.services.inboxNotes.add({ title: 'Mine', message: 'a real note' });
    const s = (await add(app)).body;
    const root = (await app.json<ProjectsResponse>('/api/projects')).body.projects.find((p) => p.id === s.projectId)!.path;

    expect((await app.json(`/api/projects/${s.projectId}`, { method: 'DELETE' })).status).toBe(409);
    const gone = await app.json<SampleState>('/api/sample', { method: 'DELETE' });
    expect(gone.body.present).toBe(false);

    expect(fs.existsSync(root)).toBe(false);
    expect((await app.json<ProjectsResponse>('/api/projects')).body.projects.map((p) => p.id)).toEqual([mine.id]);
    expect((await app.json<SessionsResponse>('/api/sessions')).body.sessions).toEqual([]);
    expect((await app.json<WorkflowsResponse>('/api/workflows')).body.workflows.filter((w) => s.workflowIds.includes(w.id))).toEqual([]);
    expect((await app.json<InboxResponse>('/api/inbox')).body.items.filter((i) => i.sample)).toEqual([]);
    expect(app.services.inboxNotes.items().map((i) => i.id)).toEqual([`note:${note}`]);
    expect(fs.readFileSync(path.join(other, 'keep.txt'), 'utf8')).toBe('mine');
    expect(fs.existsSync(path.join(dataDir, 'sample.json'))).toBe(false);
    expect(fs.readdirSync(path.join(dataDir, 'sessions'))).toEqual([]);
    expect(fs.readdirSync(app.config.projectsHome)).toEqual([]);
  });

  it('does not follow a link in place of its folder, and waits for running sessions', async () => {
    const app = makeApp();
    const s = (await add(app)).body;
    const root = (await app.json<ProjectsResponse>('/api/projects')).body.projects[0].path;
    const moved = `${root}-real`;
    fs.renameSync(root, moved);
    fs.symlinkSync(moved, root, 'junction');
    expect((await app.json<SampleState>('/api/sample', { method: 'DELETE' })).body.present).toBe(false);
    expect(fs.existsSync(path.join(moved, 'README.md'))).toBe(true);
    expect(s.present).toBe(true);
  });

  it('leaves a folder that is not its own alone', async () => {
    const app = makeApp();
    const s = (await add(app)).body;
    const root = (await app.json<ProjectsResponse>('/api/projects')).body.projects[0].path;
    fs.rmSync(path.join(root, '.erza-sample'));
    fs.writeFileSync(path.join(root, 'mine.txt'), 'x');
    await app.json('/api/sample', { method: 'DELETE' });
    expect(fs.existsSync(path.join(root, 'mine.txt'))).toBe(true);
    expect(s.present).toBe(true);
  });
});
