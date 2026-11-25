import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import type { AppEvent } from '../../server/src/features/events/index.ts';
import { makeApp } from '../support/app.ts';

describe('project lifecycle events', () => {
  it('announces a project once when it is added and once after it is removed', async () => {
    const app = makeApp();
    const heard: AppEvent[] = [];
    app.services.events.on((e) => { if (e.name === 'project-added' || e.name === 'project-removed') heard.push(e); });
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Events check' } })).body.project;
    expect(heard).toEqual([{ name: 'project-added', projectId: project.id, kind: project.kind }]);
    expect((await app.request(`/api/projects/${project.id}`, { method: 'DELETE' })).status).toBeLessThan(300);
    expect(heard.slice(1)).toEqual([{ name: 'project-removed', projectId: project.id }]);
  });
});
