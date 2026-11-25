import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, ProjectInspection } from '../../contracts/api.ts';
import { foundLine } from '../../web/src/features/projects/foundLine.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

describe('POST /api/projects/inspect and the duplicate answer of POST /api/projects', () => {
  const app = makeApp({});
  const home = tempDir('inspect');
  const folder = (name: string, git = false) => { const dir = path.join(home, name); fs.mkdirSync(path.join(dir, git ? '.git' : ''), { recursive: true }); return dir; };
  const inspect = (p: unknown) => app.json<ProjectInspection & { error?: string }>('/api/projects/inspect', { method: 'POST', body: { path: p } });

  it('reads the kind from git, changes nothing, and names the project that already holds the folder', async () => {
    const repo = folder('repo', true);
    const before = (await app.json<{ projects: Project[] }>('/api/projects')).body.projects.length;
    const found = (await inspect(repo)).body;
    expect(found).toMatchObject({ name: 'repo', git: true, kind: 'software', registered: null });
    expect((await inspect(folder('plain'))).body).toMatchObject({ git: false, kind: 'general' });
    expect((await app.json<{ projects: Project[] }>('/api/projects')).body.projects).toHaveLength(before);

    const first = await app.json<{ project: Project; existing: boolean }>('/api/projects', { method: 'POST', body: { path: repo } });
    expect(first.status).toBe(201);
    expect(first.body.existing).toBe(false);
    const again = await app.json<{ project: Project; existing: boolean }>('/api/projects', { method: 'POST', body: { path: repo } });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ existing: true, project: { id: first.body.project.id } });
    expect((await inspect(repo)).body.registered).toEqual({ id: first.body.project.id, name: 'repo' });
  });

  it('refuses what registering would refuse, in the same words', async () => {
    expect((await inspect(path.join(home, 'nowhere'))).body.error).toContain('No folder exists');
    const file = path.join(home, 'f.txt');
    fs.writeFileSync(file, 'x');
    expect((await inspect(file)).body.error).toContain('is a file, not a folder');
    expect((await inspect('relative')).body.error).toContain('must be absolute');
    expect((await inspect(undefined)).status).toBe(400);
  });

  it('words what was found', () => {
    expect(foundLine({ path: '/x', name: 'x', git: true, kind: 'software', registered: null })).toContain('software project named x');
    expect(foundLine({ path: '/x', name: 'x', git: false, kind: 'general', registered: null })).toContain('no git');
  });
});
