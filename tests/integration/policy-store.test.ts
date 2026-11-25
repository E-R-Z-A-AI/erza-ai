import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PolicyStore } from '../../server/src/features/access/index.ts';
import type { AppEvent } from '../../server/src/features/events/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const owner = { id: 'owner', kind: 'person' as const, instance: 'local' };
const personal = { kind: 'personal' as const, id: 'owner' };
const server = process.env.ACC_TEST_POSTGRES_URL;

function make(databaseUrl = '') {
  const dir = tempDir('policy-store');
  const config = loadConfig({ ...isolatedEnv(dir), ACC_PROJECT_BUDGET_USD_PER_MONTH: '40' });
  const databases = new DatabaseProviders({ dataDir: config.dataDir, databaseUrl, databaseMaxConnections: 2 });
  const events: AppEvent[] = [];
  const denies = new Map<string, ('shell' | 'network')[]>([['reviewer', ['shell']]]);
  const store = new PolicyStore({ config, databases, emit: (e) => events.push(e), personaDenies: (id) => denies.get(id) });
  return { dir, config, databases, events, denies, store };
}

describe('stored policies', () => {
  it('cost nothing until one is written: the embedded database is not even created', async () => {
    const { dir, store, databases } = make();
    const p = await store.effective({ scope: personal, projectId: 'p1', personaId: 'reviewer' });
    expect(p.monthlyUsdCap).toBe(40);
    expect(p.deniedTiers).toEqual(['shell']);
    expect(fs.existsSync(path.join(dir, 'structured'))).toBe(false);
    expect(databases.exists()).toBe(false);
  });

  for (const provider of [{ name: 'pglite', url: '' }, { name: 'postgres', url: server ?? '' }]) {
    it.skipIf(provider.name === 'postgres' && !server)(`merge with the settings on ${provider.name}, only tighten, follow persona changes, and say when they change`, async () => {
      const { store, events, denies, databases } = make(provider.url);
      const scopeId = `personal-${Date.now()}`;
      try {
        await store.put('scope', `personal:${scopeId}`, { egressHosts: { allow: ['api.example.test'] }, monthlyUsdCap: 30 }, owner);
        await store.put('project', 'p1', { egressHosts: { allow: ['api.example.test', 'evil.test'] }, monthlyUsdCap: 90, deniedTiers: ['network'] }, owner);
        const target = { scope: { kind: 'personal' as const, id: scopeId }, projectId: 'p1', personaId: 'reviewer' };
        const p = await store.effective(target);
        expect(p).toMatchObject({ egressHosts: { allow: ['api.example.test'], deny: [] }, monthlyUsdCap: 30, deniedTiers: ['network', 'shell'] });
        expect(events).toEqual([{ name: 'policy-changed', level: 'scope', levelId: `personal:${scopeId}` }, { name: 'policy-changed', level: 'project', levelId: 'p1' }]);

        denies.set('reviewer', ['shell', 'network']);
        await store.put('project', 'p1', { monthlyUsdCap: 10 }, owner);
        expect((await store.effective(target)).monthlyUsdCap).toBe(10);
        expect(await store.get('project', 'p1')).toEqual({ monthlyUsdCap: 10 });
        await expect(store.put('project', 'p1', { monthlyUsdCap: 'lots' }, owner)).rejects.toThrow(/monthlyUsdCap/);
        expect(await store.remove('project', 'p1')).toBe(true);
        expect((await store.effective(target)).monthlyUsdCap).toBe(30);
      } finally {
        await store.remove('scope', `personal:${scopeId}`);
        await databases.close();
      }
    }, 120_000);
  }
});
