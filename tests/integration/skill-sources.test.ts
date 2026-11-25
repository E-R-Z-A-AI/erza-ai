import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { KnowledgeSearchResponse, Project, SkillSourcesResponse, SkillsResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { writeSkill } from '../support/library.ts';

const names = async (app: ReturnType<typeof makeApp>) => (await app.json<SkillsResponse>('/api/skills?rescan=1')).body.skills.map((s) => s.name).sort();
const add = (app: ReturnType<typeof makeApp>, dir: unknown) => app.json<SkillSourcesResponse & { error?: string }>('/api/skills/sources', { method: 'POST', body: { path: dir } });
const remove = (app: ReturnType<typeof makeApp>, dir: string) => app.json<SkillSourcesResponse & { error?: string }>(`/api/skills/sources?path=${encodeURIComponent(dir)}`, { method: 'DELETE' });

describe('skill sources', () => {
  it('adds a folder, merges its skills into the library, and removes them again with the folder', async () => {
    const app = makeApp({ ACC_SKILL_CACHE_MS: '600000' });
    const dir = tempDir('src');
    writeSkill(dir, 'invoice-helper', { name: 'invoice-helper', description: 'Draft invoices.' });
    expect(await names(app)).toEqual([]);

    const added = await add(app, dir);
    expect(added.status).toBe(201);
    expect(added.body.sources).toEqual([{ path: dir, configured: false, exists: true }]);
    expect(await names(app)).toEqual(['invoice-helper']);

    expect((await remove(app, dir)).body.sources).toEqual([]);
    expect(await names(app)).toEqual([]);
    expect((await remove(app, dir)).status).toBe(404);
  });

  it('adding the same folder twice keeps one entry; relative and missing paths are refused', async () => {
    const app = makeApp();
    const dir = tempDir('src');
    await add(app, dir);
    expect((await add(app, dir)).body.sources).toHaveLength(1);
    expect((await add(app, 'relative/dir')).status).toBe(400);
    expect((await add(app, path.join(dir, 'nope'))).status).toBe(400);
    expect((await add(app, undefined)).status).toBe(400);
  });

  it('a folder from the environment cannot be added again, and is listed as configured', async () => {
    const dir = tempDir('envsrc');
    const app = makeApp({ ACC_SKILL_ROOTS: dir });
    const again = await add(app, dir);
    expect(again.status).toBe(409);
    expect((await app.json<SkillSourcesResponse>('/api/skills/sources')).body.sources).toEqual([{ path: dir, configured: true, exists: true }]);
  });

  it('stops at the configured limit', async () => {
    const app = makeApp({ ACC_SKILL_SOURCE_LIMIT: '2' });
    const [a, b, c] = [tempDir('s'), tempDir('s'), tempDir('s')];
    expect((await add(app, a)).status).toBe(201);
    expect((await add(app, b)).status).toBe(201);
    const third = await add(app, c);
    expect(third.status).toBe(409);
    expect(third.body.error).toMatch(/At most 2 skill folders/);
    expect((await add(app, a)).status).toBe(201);
    await remove(app, a);
    expect((await add(app, c)).status).toBe(201);
  });

  it('a source that disappears is still listed (not exists) and can be removed', async () => {
    const app = makeApp();
    const dir = tempDir('gone');
    await add(app, dir);
    fs.rmSync(dir, { recursive: true });
    expect((await app.json<SkillSourcesResponse>('/api/skills/sources')).body.sources).toEqual([{ path: dir, configured: false, exists: false }]);
    expect((await remove(app, dir)).status).toBe(200);
  });

  it('shows spec warnings for a skill that departs from the spec, without refusing it', async () => {
    const root = tempDir('warn');
    writeSkill(root, 'bad-folder', { name: 'Bad_Name', description: 'A skill.' });
    const app = makeApp({ ACC_SKILL_ROOTS: root });
    const skill = (await app.json<SkillsResponse>('/api/skills?rescan=1')).body.skills[0]!;
    const detail = (await app.json<{ skill: { warnings: string[] } }>(`/api/skills/${skill.id}`)).body.skill;
    expect(detail.warnings.join(' ')).toMatch(/lowercase letters, digits and hyphens/);
    expect(detail.warnings.join(' ')).toMatch(/must match its folder/);
  });
});

describe('the knowledge search handle', () => {
  it('is one instance for the screen and the agent tools, and mounted exactly once', async () => {
    const source = fs.readFileSync(path.join(import.meta.dirname, '../../server/src/app.ts'), 'utf8');
    expect(source.match(/new KnowledgeSearch\(/g)).toHaveLength(1);
    // Both reach the one search through the one retrieval built on it.
    expect(source.match(/new KnowledgeRetrieval\(/g)).toHaveLength(1);
    expect(source).toMatch(/new KnowledgeRetrieval\([^)]*\bsearch\b[^)]*\)/);
    expect(source).toMatch(/knowledgeSearchRoutes\(\{[^}]*\bretrieval\b[^}]*\}\)/);
    expect(source).toMatch(/agentToolRoutes\(\{[^}]*\bretrieval\b[^}]*\}\)/);

    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '600000' });
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Shared' } })).body.project;
    fs.writeFileSync(path.join(p.path, 'a.md'), 'the quokka plan\n');
    const screen = await app.json<KnowledgeSearchResponse>(`/api/projects/${p.id}/knowledge/search?q=quokka`);
    expect(screen.body.hits.map((h) => h.path)).toEqual(['a.md']);
    const tool = await app.json<KnowledgeSearchResponse>(`/api/projects/${p.id}/tools/knowledge-search`, { method: 'POST', body: { query: 'quokka' } });
    expect(tool.body.hits.map((h) => h.path)).toEqual(['a.md']);
    expect(tool.body.index.indexedAt).toBe(screen.body.index.indexedAt);
  });
});
