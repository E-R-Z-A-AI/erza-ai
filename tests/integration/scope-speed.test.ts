import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProjectScope, ProjectValuesResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const OWNER = { kind: 'personal' as const, id: 'owner' };

describe('settings that projects set for themselves', () => {
  it('lists the projects that set their own value, by setting', async () => {
    const app = makeApp();
    const a = app.registry.add(tempDir('p'));
    const b = app.registry.add(tempDir('p'));
    await app.json(`/api/projects/${a.id}/limits`, { method: 'PUT', body: { monthlyUsdCap: 3 } });
    await app.json(`/api/projects/${b.id}/limits`, { method: 'PUT', body: { allowedModels: ['m1'] } });
    app.registry.update(a.id, { retrieval: 'graph' });
    const { values } = (await app.json<ProjectValuesResponse>('/api/settings-project-values')).body;
    expect(values.ACC_PROJECT_BUDGET_USD_PER_MONTH.map((p) => p.id)).toEqual([a.id]);
    expect(values.ACC_KNOWLEDGE_STRATEGY.map((p) => p.id)).toEqual([a.id]);
    expect(values.ACC_AGILE_REVIEW_LIMIT).toBeUndefined();
  });

  it('reads the default approval tiers as a line, and a changed default never reaches an existing project (D6)', async () => {
    const app = makeApp();
    const before = app.registry.add(tempDir('p'));
    expect(app.registry.get(before.id)?.approvalPolicy ?? {}).toEqual({});
    expect((await app.json('/api/settings/ACC_APPROVAL_DEFAULT_READ', { method: 'PUT', body: { value: 'allow-logged', confirmDangerous: true } })).status).toBe(200);
    expect(app.registry.get(before.id)?.approvalPolicy ?? {}).toEqual({});
    expect(app.registry.add(tempDir('p')).approvalPolicy).toEqual({ read: 'allow-logged' });
  });
});

// Targets of spec 41 section 4.4, to be calibrated: generous bounds so a loaded machine does not flake.
describe('speed (AC-24)', () => {
  it('resolves a warm policy fast and reads the scope of 50 projects with 30 personas', async () => {
    const app = makeApp();
    const projects = Array.from({ length: 50 }, () => app.registry.add(tempDir('p')));
    for (let i = 0; i < 30; i++) await app.json('/api/personas', { method: 'POST', body: { name: `Persona ${i}`, instructions: 'x', profileId: 'claude', denies: [] } });
    await app.services.policies.effective({ scope: OWNER, projectId: projects[0].id });
    const warm = process.hrtime.bigint();
    for (let i = 0; i < 100; i++) await app.services.policies.effective({ scope: OWNER, projectId: projects[0].id });
    const perCallMs = Number(process.hrtime.bigint() - warm) / 1e6 / 100;
    console.info(`AC-24 warm PolicyStore.effective: ${perCallMs.toFixed(3)} ms per call`);
    expect(perCallMs).toBeLessThan(5);
    const start = performance.now();
    const view = (await app.json<ProjectScope>(`/api/projects/${projects[0].id}/scope`)).body;
    const took = performance.now() - start;
    console.info(`AC-24 GET scope with 50 projects and 30 personas: ${took.toFixed(1)} ms`);
    expect(view.unread).toEqual([]);
    const out = path.resolve(import.meta.dirname, '../../.acc-test');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'scope-speed.json'), JSON.stringify({ at: new Date().toISOString(), warmEffectiveMsPerCall: perCallMs, scopeReadMs: took, projects: 50, personas: 30 }, null, 2));
    expect(took).toBeLessThan(500);
  }, 120_000);
});
