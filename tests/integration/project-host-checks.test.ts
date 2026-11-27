import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

describe("a project's host checks setting", () => {
  it('turns on only with a confirmation, is audited, and turns off again without one', async () => {
    const app = makeApp();
    const id = app.registry.add(tempDir('host-checks')).id;
    const patch = (body: Record<string, unknown>) => app.json<{ project: Project }>(`/api/projects/${id}`, { method: 'PATCH', body });
    const refused = await app.json<{ error: string }>(`/api/projects/${id}`, { method: 'PATCH', body: { hostChecks: true } });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('outside the sandbox');
    expect((await patch({ hostChecks: 'yes' })).status).toBe(400);
    expect((await patch({ hostChecks: true, confirmDangerous: true })).body.project.hostChecks).toBe(true);
    expect(app.services.audit.snapshot({ area: 'approvals', projectId: id }).rows.some((r) => r.action === 'host checks changed' && r.outcome === 'on')).toBe(true);
    expect((await patch({ hostChecks: false })).body.project.hostChecks).toBeUndefined();
    expect(app.registry.get(id)?.hostChecks).toBeUndefined();
  });

  it('is refused for the token file even with a confirmation', async () => {
    const app = makeApp();
    const id = app.registry.add(tempDir('host-checks-token')).id;
    expect((await app.json(`/api/projects/${id}`, { method: 'PATCH', token: app.token, body: { hostChecks: true, confirmDangerous: true } })).status).toBe(403);
    expect(app.registry.get(id)?.hostChecks).toBeUndefined();
  });
});
