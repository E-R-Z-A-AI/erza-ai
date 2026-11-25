import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProjectScope } from '../../contracts/api.ts';
import { scopeView } from '../../server/src/features/projects/index.ts';
import { twoProjects } from '../support/two-projects.ts';

const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.name !== 'structured').flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('the project scope read', () => {
  it('reports every value from personal or default on a fresh project, and writes no file (AC-21)', async () => {
    const { app, a } = await twoProjects();
    const before = walk(app.config.dataDir).map((f) => `${f}:${fs.statSync(f).size}`).sort();
    const view = (await app.json<ProjectScope>(`/api/projects/${a.id}/scope`)).body;
    expect(view.unread).toEqual([]);
    expect(view.values.length).toBeGreaterThanOrEqual(8);
    const set = view.values.filter((v) => v.from === 'project').map((v) => v.id);
    expect(set).toEqual(['spend.models']);
    for (const v of view.values.filter((x) => !['spend.models'].includes(x.id))) expect(['personal', 'default'], v.id).toContain(v.from);
    expect(walk(app.config.dataDir).map((f) => `${f}:${fs.statSync(f).size}`).sort()).toEqual(before);
  });

  it('names a reader that failed instead of drawing a default', async () => {
    const view = await scopeView({ ok: () => [], broken: () => { throw new Error('x'); } })('p');
    expect(view.unread).toEqual(['broken']);
  });

  it('shows a project value as set here, and Reset puts it back', async () => {
    const { app, a } = await twoProjects({ ACC_PROJECT_BUDGET_USD_PER_MONTH: '20' });
    await app.json(`/api/projects/${a.id}/limits`, { method: 'PUT', body: { monthlyUsdCap: 8 } });
    const row = async () => (await app.json<ProjectScope>(`/api/projects/${a.id}/scope`)).body.values.find((v) => v.id === 'spend.budget')!;
    expect(await row()).toMatchObject({ shown: '$8 a month', from: 'project', reset: true, inherited: 'Your default: $20 a month' });
    await app.json(`/api/projects/${a.id}/limits/monthlyUsdCap`, { method: 'DELETE' });
    expect(await row()).toMatchObject({ shown: '$20 a month', from: 'personal', reset: false });
  });

  it('shows the background summaries choice for the project', async () => {
    const { app, a } = await twoProjects();
    const row = async () => (await app.json<ProjectScope>(`/api/projects/${a.id}/scope`)).body.values.find((v) => v.id === 'knowledge.background')!;
    expect(await row()).toMatchObject({ shown: 'Not asked yet', from: 'default' });
    await app.services.background.answer(a.id, 'never', { kind: 'ask' });
    expect(await row()).toMatchObject({ shown: 'Never in this project', from: 'project' });
  });
});
