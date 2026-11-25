import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import { sessionExtras } from '../../server/src/session-context.ts';
import { makeApp } from '../support/app.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';
import { writeSkill } from '../support/library.ts';

describe('skills for a session started without a picker', () => {
  it('keeps the repo\'s own skills when narrowing drops them or finds none needed; an explicit pick still wins', async () => {
    const lib = tempDir('narrow-lib');
    writeSkill(lib, 'lib-b', { name: 'lib-b', description: 'From the library.' });
    const repo = plainRepo('narrow');
    writeSkill(path.join(repo, '.claude/skills'), 'repo-a', { name: 'repo-a', description: 'From the repository.' });
    const app = makeApp({ ACC_SKILL_ROOTS: lib });
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: repo } })).body.project;
    const { config, library, connections, memory, registry } = app.services;
    library.refresh();
    const ids = Object.fromEntries(library.all().map((s) => [s.name, s.id]));
    for (const id of Object.values(ids)) await app.json(`/api/projects/${project.id}/skills/${encodeURIComponent(id)}`, { method: 'PUT', body: { enabled: true } });
    const names = async (narrowed: string[] | null, skills?: string[]) => (await sessionExtras({ config, library, connections, memory, narrow: async () => narrowed })(registry.require(project.id), null, { prompt: 'do it', ...(skills ? { skills } : {}) })).skills!.map((s) => s.name).sort();

    expect(await names([ids['lib-b']])).toEqual(['lib-b', 'repo-a']);
    expect(await names([])).toEqual(['repo-a']);
    expect(await names(null)).toEqual(['lib-b', 'repo-a']);
    expect(await names(null, [ids['lib-b']])).toEqual(['lib-b']);
  });
});
