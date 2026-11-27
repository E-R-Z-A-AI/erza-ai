import { describe, expect, it } from 'vitest';
import type { Project, ProjectPermissions, TestResult } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

describe("a project's autonomy setting", () => {
  it('is turned on only with a confirmation, recorded in Activity, and turned off again with null', async () => {
    const app = makeApp();
    try {
      const id = app.registry.add(tempDir('autonomy-project')).id;
      const patch = (body: Record<string, unknown>) => app.json<{ project: Project }>(`/api/projects/${id}`, { method: 'PATCH', body });
      expect((await patch({ autonomy: 'auto' })).status).toBe(409);
      expect((await patch({ autonomy: 'everything' })).status).toBe(400);
      expect((await patch({ autonomy: 'auto', confirmDangerous: true })).body.project.autonomy).toBe('auto');
      expect((await patch({ autonomy: 'bypass' })).status).toBe(409);
      expect((await patch({ autonomy: null })).body.project.autonomy).toBeUndefined();
      expect(app.registry.get(id)?.autonomy).toBeUndefined();
    } finally {
      await (app as { close?: () => Promise<void> }).close?.();
    }
  });
});

describe('what a project lets agents do without asking', () => {
  it('turns on only with a confirmation, one at a time, and turning it off needs none', async () => {
    const app = makeApp();
    const id = app.registry.add(tempDir('loosen-project')).id;
    const patch = (body: Record<string, unknown>) => app.json<{ project: Project }>(`/api/projects/${id}`, { method: 'PATCH', body });
    for (const body of [{ approvalPolicy: { shell: 'allow-logged' } }, { fullAccess: true }, { runUnreadable: true }, { trustedScripts: true }, { keepRuntimeMcp: true }]) {
      expect((await patch(body)).status, JSON.stringify(body)).toBe(409);
      expect((await patch({ ...body, confirmDangerous: true })).status, JSON.stringify(body)).toBe(200);
    }
    expect((await patch({ approvalPolicy: { shell: 'ask' }, fullAccess: false, runUnreadable: false, trustedScripts: false, keepRuntimeMcp: false })).status).toBe(200);
    expect((await patch({ approvalPolicy: { shell: 'ask' } })).status).toBe(200);
  });

  it('is refused for the token file even with a confirmation', async () => {
    const app = makeApp();
    const id = app.registry.add(tempDir('loosen-token')).id;
    expect((await app.json(`/api/projects/${id}`, { method: 'PATCH', token: app.token, body: { fullAccess: true, confirmDangerous: true } })).status).toBe(403);
  });
});

describe('the permissions screen and check', () => {
  it('show a loose automatic line and let an ordinary step through, but not a flagged one', async () => {
    const app = makeApp();
    try {
      const id = app.registry.add(tempDir('autonomy-view')).id;
      const view = async () => (await app.json<ProjectPermissions>(`/api/projects/${id}/permissions`)).body.layers.find((l) => l.layer === 'policy')!;
      const test = async (body: Record<string, unknown>) => (await app.json<TestResult>(`/api/projects/${id}/permissions/test`, { method: 'POST', body })).body;
      expect((await view()).items.find((i) => i.key === 'autonomy')?.loose).toBe(false);
      expect((await test({ tool: 'Edit', paths: ['a.txt'] })).decision).toBe('ask');
      await app.json(`/api/projects/${id}`, { method: 'PATCH', body: { autonomy: 'auto', confirmDangerous: true } });
      expect((await view()).items.find((i) => i.key === 'autonomy')?.loose).toBe(true);
      expect((await view()).risk).toBe('loosens');
      expect((await test({ tool: 'Edit', paths: ['a.txt'] })).decision).toBe('allow');
      expect((await test({ tool: 'Bash', command: 'rm -rf /' })).decision).toBe('refuse');
    } finally {
      await (app as { close?: () => Promise<void> }).close?.();
    }
  });
});
