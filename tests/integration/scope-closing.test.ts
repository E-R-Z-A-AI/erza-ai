import { describe, expect, it } from 'vitest';
import type { Project, ProjectPermissions } from '../../contracts/api.ts';
import { searchIn } from '../../server/src/features/workflows/engine/knowledge-scope.ts';
import type { FlowBindings } from '../../server/src/features/workflows/engine/flow-port.ts';
import { makeApp } from '../support/app.ts';
import { plainRepo } from '../support/fixture.ts';

describe('a search by source id', () => {
  const calls: { only?: string[]; projects?: string[] }[] = [];
  const flow = { knowledge: async (_q: string, _l: number, only?: string[], projects?: string[]) => { calls.push({ only, projects }); return []; } } as unknown as FlowBindings;
  it('stays in the run project (D17)', async () => {
    calls.length = 0;
    await searchIn(flow, 'A', ['documents'], 'q', 3);
    expect(calls).toEqual([{ only: ['documents'], projects: ['A'] }]);
  });
});

describe('a new project (AC-7)', () => {
  it('holds no grant', async () => {
    const app = makeApp();
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: plainRepo('scope', 'fresh') } })).body.project;
    const view = (await app.json<ProjectPermissions>(`/api/projects/${p.id}/permissions`)).body;
    const loose = view.layers.flatMap((l) => l.items).filter((i) => i.loose && i.key !== 'sandbox');
    expect(loose).toEqual([]);
  });
});

describe('the settings that loosen a guard (AC-11)', () => {
  const put = (a: ReturnType<typeof makeApp>, key: string, value: string, confirmDangerous = false) => a.json(`/api/settings/${key}`, { method: 'PUT', body: { value, ...(confirmDangerous ? { confirmDangerous } : {}) } });
  it.each([
    ['ACC_APPROVAL_DEFAULT_SHELL', 'allow-logged', 'ask'],
    ['ACC_APPROVAL_DEFAULT_EXTERNAL', 'allow-logged', 'ask'],
    ['ACC_CODEX_WORKSPACE_NETWORK', '1', '0'],
  ])('%s asks a confirm to loosen and none to tighten', async (key, loose, tight) => {
    const a = makeApp();
    expect((await put(a, key, loose)).status).toBe(409);
    expect((await put(a, key, loose, true)).status).toBe(200);
    expect((await put(a, key, tight)).status).toBe(200);
  });
});
