import { afterAll, describe, expect, it } from 'vitest';
import type { MemoryResponse, Project } from '../../contracts/api.ts';
import { flowBindings, type FlowDeps } from '../../server/src/features/workflows/engine/flow-wiring.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { plainRepo, removeTree } from '../support/fixture.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

const register = async (app: TestApp, name: string) => {
  const root = plainRepo('scope', name);
  dirs.push(root);
  return (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
};
const add = (app: TestApp, body: Record<string, unknown>) => app.json<MemoryResponse>('/api/memory/entries', { method: 'POST', body });

describe('a workflow memory search', () => {
  it('reads its own project and the all-projects entries, never another project', async () => {
    const app = makeApp();
    const a = await register(app, 'alpha');
    const b = await register(app, 'beta');
    await add(app, { text: 'release rule for alpha', kind: 'fact', projectId: a.id });
    await add(app, { text: 'release rule for beta', kind: 'fact', projectId: b.id });
    await add(app, { text: 'release rule for everyone', kind: 'fact', projectId: null });
    for (const t of ['lunch menu is soup', 'office closes early', 'parking is behind']) await add(app, { text: t, kind: 'fact', projectId: null });
    const flow = flowBindings({ memory: app.services.memory } as unknown as FlowDeps);
    const texts = async (projectId: string | null) => (await flow.memorySearch('release rule', 10, projectId)).map((h) => h.text).sort();
    expect(await texts(a.id)).toEqual(['release rule for alpha', 'release rule for everyone']);
    expect(await texts(b.id)).toEqual(['release rule for beta', 'release rule for everyone']);
    expect(await texts(null)).toEqual(['release rule for everyone']);
  });
});
describe('the data guard settings', () => {
  const put = (a: TestApp, key: string, body: Record<string, unknown>) => a.json(`/api/settings/${key}`, { method: 'PUT', body });
  it('ask a confirm to loosen, not to tighten', async () => {
    const a = makeApp();
    expect((await put(a, 'ACC_DATA_GUARD', { value: '0' })).status).toBe(409);
    expect(a.config.dataGuard).toBe(true);
    expect((await put(a, 'ACC_DATA_GUARD_MODE', { value: 'warn' })).status).toBe(409);
    expect(a.config.dataGuardMode).toBe('block');
    expect((await put(a, 'ACC_DATA_GUARD', { value: '0', confirmDangerous: true })).status).toBe(200);
    expect((await put(a, 'ACC_DATA_GUARD_MODE', { value: 'warn', confirmDangerous: true })).status).toBe(200);
    expect((await put(a, 'ACC_DATA_GUARD', { value: '1' })).status).toBe(200);
    expect((await put(a, 'ACC_DATA_GUARD_MODE', { value: 'block' })).status).toBe(200);
    expect(a.config).toMatchObject({ dataGuard: true, dataGuardMode: 'block' });
  });
  it('ask a confirm to reset to a looser value, not to a tighter one', async () => {
    const a = makeApp({ ACC_DATA_GUARD: '0' });
    expect((await put(a, 'ACC_DATA_GUARD', { value: '1' })).status).toBe(200);
    expect((await a.json('/api/settings/ACC_DATA_GUARD', { method: 'DELETE', body: {} })).status).toBe(409);
    expect((await a.json('/api/settings/ACC_DATA_GUARD', { method: 'DELETE', body: { confirmDangerous: true } })).status).toBe(200);
    expect(a.config.dataGuard).toBe(false);
    expect((await put(a, 'ACC_DATA_GUARD', { value: '1' })).status).toBe(200);
    expect((await put(a, 'ACC_DATA_GUARD', { value: '0', confirmDangerous: true })).status).toBe(200);
    expect(a.config.dataGuard).toBe(false);
  });
});
