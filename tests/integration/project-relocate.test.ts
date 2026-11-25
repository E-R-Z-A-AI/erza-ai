import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DiscoverResponse, Project } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

describe('PATCH /api/projects/:id with a new folder', () => {
  const app = makeApp({});
  const home = tempDir('relocate');
  const folder = (name: string) => { const dir = path.join(home, name); fs.mkdirSync(dir, { recursive: true }); return dir; };
  const add = async (dir: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: dir } })).body.project;
  const move = (id: string, to: string) => app.json<{ project: Project; error?: string }>(`/api/projects/${id}`, { method: 'PATCH', body: { path: to } });

  it('keeps the project id, refuses a missing or already registered folder, and counts the new folder as registered', async () => {
    const old = folder('old-place');
    const project = await add(old);
    const other = await add(folder('other'));
    fs.rmSync(old, { recursive: true });

    expect((await move(project.id, path.join(home, 'nowhere'))).status).toBe(400);
    const taken = await move(project.id, other.path);
    expect(taken.status).toBe(409);
    expect(taken.body.error).toContain('already registered');

    const fresh = folder('new-place');
    const moved = await move(project.id, fresh);
    expect(moved.status).toBe(200);
    expect(moved.body.project).toMatchObject({ id: project.id, path: fs.realpathSync.native(fresh), name: project.name });

    expect((await add(fresh)).id).toBe(project.id);
    expect((await app.json<{ projects: Project[] }>('/api/projects')).body.projects.filter((p) => p.path === moved.body.project.path)).toHaveLength(1);
    fs.mkdirSync(path.join(fresh, '.git'));
    const found = (await app.json<DiscoverResponse>('/api/projects/discover', { method: 'POST', body: { roots: [home] } })).body;
    expect(found.candidates.map((c) => c.path)).not.toContain(fs.realpathSync.native(fresh));
  });
});
