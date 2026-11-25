import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { migratePersona } from '../../server/src/features/personas/legacy.ts';
import { PersonaStore } from '../../server/src/features/personas/store.ts';
import { tempDir } from '../support/fixture.ts';

const v1 = { id: 'id-1', name: 'Reviewer', instructions: '## Role\nReview only.\n\nMore.', instructionsFile: 'C:\\notes\\r.md', profileId: 'claude', denies: ['write', 'shell'], budgetUsdPerMonth: 5, next: 'id-2', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' };
const second = { ...v1, id: 'id-2', name: 'Builder', next: null, denies: [], budgetUsdPerMonth: null };

const open = (dir: string) => new PersonaStore(new Store(dir), loadConfig({ ACC_DATA_DIR: dir }));

describe('persona migration (AC-1)', () => {
  it('keeps id, name, profile, limits, next and the file; instructions become freeText; the role line is the purpose', () => {
    const v2 = migratePersona(v1 as never);
    expect(v2).toMatchObject({ id: 'id-1', schemaVersion: 2, revision: 1, profileId: 'claude', instructionsFile: 'C:\\notes\\r.md', next: 'id-2', identity: { name: 'Reviewer', symbol: null, purpose: 'Review only.' }, createdAt: v1.createdAt, updatedAt: v1.updatedAt });
    expect(v2.personality.freeText).toBe(v1.instructions);
    expect(v2.limits).toEqual({ denies: ['write', 'shell'], budgetUsdPerMonth: 5, ceiling: null });
    expect(v2.personality).toMatchObject({ language: 'auto', thinking: null, tone: null, traits: { picks: [], other: [] } });
  });

  it('rewrites a v1 file once as v2, keeps a one-time backup, and a second open changes nothing', () => {
    const dir = tempDir('persona-mig');
    fs.writeFileSync(path.join(dir, 'personas.json'), JSON.stringify({ personas: [v1, second] }));
    const first = open(dir);
    expect(first.migrated).toBe(2);
    expect(first.get('id-1')).toMatchObject({ name: 'Reviewer', instructions: v1.instructions, denies: ['write', 'shell'], next: 'id-2', revision: 1 });
    const backup = fs.readFileSync(path.join(dir, 'personas.v1.json'), 'utf8');
    expect(JSON.parse(backup).personas).toHaveLength(2);
    const written = fs.readFileSync(path.join(dir, 'personas.json'), 'utf8');
    expect(JSON.parse(written).schemaVersion).toBe(2);

    const again = open(dir);
    expect(again.migrated).toBe(0);
    expect(fs.readFileSync(path.join(dir, 'personas.json'), 'utf8')).toBe(written);
    expect(fs.readFileSync(path.join(dir, 'personas.v1.json'), 'utf8')).toBe(backup);
    expect(again.list()).toEqual(first.list());
  });

  it('never overwrites an existing backup', () => {
    const dir = tempDir('persona-mig');
    fs.writeFileSync(path.join(dir, 'personas.v1.json'), JSON.stringify({ personas: [], marker: 'keep' }));
    fs.writeFileSync(path.join(dir, 'personas.json'), JSON.stringify({ personas: [v1] }));
    open(dir);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'personas.v1.json'), 'utf8')).marker).toBe('keep');
  });

  it('quarantines a file with a record that fails the old validation, and starts empty', () => {
    const dir = tempDir('persona-mig');
    fs.writeFileSync(path.join(dir, 'personas.json'), JSON.stringify({ personas: [{ ...v1, denies: ['read'] }] }));
    const s = open(dir);
    expect(s.list()).toEqual([]);
    expect(s.recovered).not.toBeNull();
  });
});
