import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PersonaChange } from '../../contracts/api.ts';
import { PersonaStore } from '../../server/src/features/personas/index.ts';
import { fieldsFromV1 } from '../../server/src/features/personas/legacy.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { tempDir } from '../support/fixture.ts';

const setup = () => {
  const config = loadConfig({ ACC_DATA_DIR: path.join(tempDir('persona-proposals'), 'data') });
  const store = new PersonaStore(new Store(config.dataDir), config);
  const fields = fieldsFromV1({ name: 'Reviewer', instructions: 'Review carefully.', instructionsFile: null, profileId: 'claude', denies: ['write', 'network'], budgetUsdPerMonth: 5, next: null });
  const made = store.create({ ...fields, skills: { library: [{ skillId: 'lint' }], own: [] }, tools: { mcp: ['github'], connectors: [] } });
  return { store, made };
};
const limitsOf = (store: PersonaStore, id: string) => JSON.stringify([store.get(id)!.limits, store.get(id)!.tools, store.get(id)!.knowledge, store.get(id)!.profileId]);

describe('learning proposals change a persona only within its personality and skills (AC-17, AC-S3)', () => {
  it('applies a personality change and a skills change, bumping the revision, with limits byte-equal', () => {
    const { store, made } = setup();
    const locked = limitsOf(store, made.id);
    store.applyChange(made.id, { field: 'personality', set: { freeText: 'Review carefully and say why.', tone: 'blunt' } });
    expect(store.get(made.id)!.personality).toMatchObject({ freeText: 'Review carefully and say why.', tone: 'blunt' });
    store.applyChange(made.id, { field: 'skills', add: [{ skillId: 'tests' }], remove: ['lint'] });
    expect(store.get(made.id)!.skills.library).toEqual([{ skillId: 'tests' }]);
    expect(store.get(made.id)!.revision).toBe(made.revision + 2);
    expect(limitsOf(store, made.id)).toBe(locked);
  });

  it.each([
    ['limits', { field: 'limits', set: { denies: [] } }],
    ['denies through the personality', { field: 'personality', set: { denies: [] } }],
    ['the budget beside a change', { field: 'personality', set: { freeText: 'x' }, budgetUsdPerMonth: null }],
    ['tools', { field: 'tools', set: { mcp: ['slack'] } }],
    ['the ceiling', { field: 'personality', set: { ceiling: { connections: [] } } }],
    ['knowledge', { field: 'knowledge', set: { learn: true } }],
    ['skills through a set', { field: 'skills', set: { library: [] } }],
    ['hidden characters in the free text', { field: 'personality', set: { freeText: 'ok\u202Eevil' } }],
  ])('refuses a forged change to %s and leaves the persona as it was', (_name, change) => {
    const { store, made } = setup();
    const before = JSON.stringify(store.get(made.id));
    expect(() => store.applyChange(made.id, change as unknown as PersonaChange)).toThrow();
    expect(JSON.stringify(store.get(made.id))).toBe(before);
  });
});
