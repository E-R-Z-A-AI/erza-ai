import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import { offeredMcp, sessionExtras } from '../../server/src/session-context.ts';
import { makeApp } from '../support/app.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';
import { writeSkill } from '../support/library.ts';

describe('a persona\'s skills and tools (AC-13, AC-14)', () => {
  it('adds its library skills in a project that did not enable them, skipping an id the library lost', async () => {
    const lib = tempDir('persona-skills-lib');
    writeSkill(lib, 'enabled-one', { name: 'enabled-one', description: 'On in the project.' });
    writeSkill(lib, 'persona-one', { name: 'persona-one', description: 'Bound to the persona.' });
    const repo = plainRepo('persona-skills');
    const app = makeApp({ ACC_SKILL_ROOTS: lib });
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: repo } })).body.project;
    const { config, library, connections, memory, registry } = app.services;
    library.refresh();
    const ids = Object.fromEntries(library.all().map((s) => [s.name, s.id]));
    await app.json(`/api/projects/${project.id}/skills/${encodeURIComponent(ids['enabled-one'])}`, { method: 'PUT', body: { enabled: true } });
    const names = async (persona?: { skills: string[]; mcp: string[] }) => (await sessionExtras({ config, library, connections, memory })(registry.require(project.id), null, { prompt: 'go', ...(persona ? { persona } : {}) })).skills!.map((s) => s.name).sort();
    expect(await names()).toEqual(['enabled-one']);
    expect(await names({ skills: [ids['persona-one'], 'gone-from-library', ids['enabled-one']], mcp: [] })).toEqual(['enabled-one', 'persona-one']);
    expect(path.isAbsolute(library.find(ids['persona-one'])!.path)).toBe(true);
  });

  it('narrows connections to the ones the project enabled and the persona lists, keeping ERZA\'s own', () => {
    const enabled = ['erza-tools', 'github', 'linear'];
    expect(offeredMcp(enabled, undefined, undefined, ['erza-tools'])).toEqual(enabled);
    expect(offeredMcp(enabled, undefined, [], ['erza-tools'])).toEqual(enabled);
    expect(offeredMcp(enabled, undefined, ['github', 'slack'], ['erza-tools'])).toEqual(['erza-tools', 'github']);
    expect(offeredMcp(enabled, ['linear'], ['github'], ['erza-tools'])).toEqual(['erza-tools']);
    expect(offeredMcp(enabled, ['github', 'linear'], undefined, [])).toEqual(['github', 'linear']);
  });
});

describe('own skill bodies have one source and reach the session as a copy', () => {
  it('keeps bodies in personas-skills.json, not the persona list, and opens with a readable copy', async () => {
    const { loadConfig } = await import('../../server/src/shared/config.ts');
    const { Store } = await import('../../server/src/shared/store.ts');
    const { PersonaDirectory, PersonaPlacements, PersonaStore } = await import('../../server/src/features/personas/index.ts');
    const { fieldsFromV1 } = await import('../../server/src/features/personas/legacy.ts');
    const fs = await import('node:fs');
    const config = loadConfig({ ACC_DATA_DIR: path.join(tempDir('own-store'), 'data') });
    const store = new PersonaStore(new Store(config.dataDir), config);
    const fields = fieldsFromV1({ name: 'Linker', instructions: '', instructionsFile: null, profileId: 'claude', denies: [], budgetUsdPerMonth: null, next: null });
    const made = store.create({ ...fields, skills: { library: [], own: [{ id: 'links', name: 'Links', description: 'd', body: 'BODY-TEXT' }] } });
    expect(fs.readFileSync(path.join(config.dataDir, 'personas.json'), 'utf8')).not.toContain('BODY-TEXT');
    expect(fs.readFileSync(path.join(config.dataDir, 'personas-skills.json'), 'utf8')).toContain('BODY-TEXT');
    const again = new PersonaStore(new Store(config.dataDir), config);
    expect(again.get(made.id)!.skills.own[0].body).toBe('BODY-TEXT');
    const opened = await new PersonaDirectory(again, config, new PersonaPlacements(new Store(config.dataDir))).open(made.id);
    expect(opened.bindings.own).toHaveLength(1);
    expect(opened.bindings.own[0].path.startsWith(config.personaSkillsDir)).toBe(true);
    expect(fs.readFileSync(opened.bindings.own[0].path, 'utf8')).toContain('BODY-TEXT');
  });
});
