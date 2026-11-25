import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import type { BranchChanges, PullResponse } from '../../contracts/changes.ts';
import { makeApp } from '../support/app.ts';
import { git, plainRepo } from '../support/fixture.ts';

describe('changes routes', () => {
  async function setup() {
    const repo = plainRepo('changes-routes');
    const app = makeApp({ ACC_EVIDENCE_GH: 'erza-no-such-gh' });
    const r = await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: repo } });
    return { app, repo, id: r.body.project.id };
  }

  it('answers a plain note when gh is not installed', async () => {
    const { app, id } = await setup();
    const r = await app.json<PullResponse>(`/api/projects/${id}/changes/pull?branch=feature/x`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'unavailable', branch: 'feature/x' });
    expect((r.body as { note: string }).note).toMatch(/not installed/);
  });

  it('rejects a missing or option-like branch', async () => {
    const { app, id } = await setup();
    expect((await app.json(`/api/projects/${id}/changes/pull`)).status).toBe(400);
    expect((await app.json(`/api/projects/${id}/changes/pull?branch=--x`)).status).toBe(400);
    expect((await app.json(`/api/projects/${id}/changes?base=--x`)).status).toBe(400);
  });

  it('lists the changes of the current branch', async () => {
    const { app, repo, id } = await setup();
    git(repo, 'checkout', '-q', '-b', 'topic');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'empty');
    const r = await app.json<BranchChanges>(`/api/projects/${id}/changes`);
    expect(r.status).toBe(200);
    expect(r.body.branch).toBe('topic');
    expect(r.body.branches).toContain('topic');
    expect(r.body.files).toEqual([]);
  });
});
