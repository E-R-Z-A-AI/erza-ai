import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { SessionRecord, SessionResponse, SkillSetPlan, SkillSetsResponse } from '../../contracts/api.ts';
import type { ProviderAdapter, TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { writeSkill } from '../support/library.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

const prompts: string[] = [];
const record = async (ctx: TurnContext) => { prompts.push(ctx.prompt); ctx.emit({ kind: 'init', providerSessionId: 'set-1' }); ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); };
const caps = { approvals: true, resume: true, cancel: true, hookEvents: false };
const native: ProviderAdapter = { ...scriptedProvider('native', record, { capabilities: { ...caps, skillAllowlist: true } }), nativeSkillName: (s) => s.name };
const listing = scriptedProvider('listing', record, { capabilities: { ...caps, skillAllowlist: false } });

async function setUp(env: Record<string, string> = {}) {
  const lib = tempDir('sets-lib');
  writeSkill(lib, 'market-research', { name: 'market-research', description: 'Find what already exists.' });
  writeSkill(lib, 'page-audit', { name: 'page-audit', description: 'Check a page for problems.' });
  writeSkill(lib, 'implement-feature', { name: 'implement-feature', description: 'Make the change.' });
  const repo = plainRepo('sets');
  dirs.push(lib, repo);
  const app = makeApp({ ACC_SKILL_ROOTS: lib, ...env }, [native, listing]);
  const projectId = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: repo } })).body.project.id;
  app.services.library.refresh();
  const id = Object.fromEntries(app.services.library.all().map((s) => [s.name, s.id]));
  for (const skill of Object.values(id)) await app.json(`/api/projects/${projectId}/skills/${encodeURIComponent(skill)}`, { method: 'PUT', body: { enabled: true } });
  return { app, projectId, id, lib };
}

const settled = (app: TestApp, sid: string) => waitFor(async () => { const r = app.sessions.get(sid)!; return r.status === 'completed' && r; }, 20_000);
const start = async (app: TestApp, body: Record<string, unknown>) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { prompt: 'do it', ...body } }));

describe('a skill set given to a session', () => {
  it('reaches the first turn as ordered steps, opened by name where the runtime can be limited and by file otherwise', async () => {
    const { app, projectId, id } = await setUp();
    const skills = [id['page-audit'], id['market-research']];

    prompts.length = 0;
    const one = await start(app, { projectId, provider: 'native', skills, skillSet: { name: null } });
    expect(one.status).toBe(201);
    const done = await settled(app, one.body.session.id);
    expect(prompts[0]).toContain(app.config.skillSetPrompt);
    expect(prompts[0]).toMatch(/1\. page-audit \(review\): .*First open the skill "page-audit" with your Skill tool; when done, list what you found/);
    expect(prompts[0]).toMatch(/2\. market-research \(explore\): .*First open the skill "market-research" with your Skill tool/);
    expect(prompts[0]).not.toContain('Skills chosen for this session');
    // The person's order is kept, and the record says ERZA proposed otherwise.
    expect(done.capabilities?.skillSet).toMatchObject({ name: null, steps: [{ id: id['page-audit'], basis: 'person' }, { id: id['market-research'], basis: 'person' }] });
    expect(done.capabilities?.skillSet?.steps[0].reason).toMatch(/^placed here by you; ERZA proposed step 2/);

    app.sessions.continue(done.id, 'more');
    await waitFor(async () => prompts.length === 2);
    expect(prompts[1]).toBe('more');

    const two = await start(app, { projectId, provider: 'listing', skills: [id['market-research'], id['implement-feature']], skillSet: { name: 'Look then build' } });
    const listed = await settled(app, two.body.session.id);
    expect(prompts[2]).toMatch(/1\. market-research \(explore\): .*First read its instructions file .*market-research[\\/]SKILL\.md/);
    expect(prompts[2]).toMatch(/2\. implement-feature \(build\): .*say what changed and where/);
    expect(listed.capabilities).toMatchObject({ skillsRestricted: false, skillSet: { name: 'Look then build', steps: [{ basis: 'stage' }, { basis: 'stage' }] } });
  });

  it('is refused without its skills, and a plain pick stays a plain list', async () => {
    const { app, projectId, id } = await setUp();
    expect((await start(app, { projectId, provider: 'native', skillSet: { name: null } })).status).toBe(400);
    expect((await start(app, { projectId, provider: 'native', skills: [id['page-audit']], skillSet: 'x' })).status).toBe(400);
    const plain = await start(app, { projectId, provider: 'listing', skills: [id['page-audit'], id['market-research']] });
    expect((await settled(app, plain.body.session.id) as SessionRecord).capabilities?.skillSet).toBeUndefined();
  });
});

describe('saved skill sets', () => {
  it('plan, save, replace by name ignoring case, list and remove, within their limits', async () => {
    const { app, projectId, id } = await setUp({ ACC_SKILL_SET_LIMIT: '1', ACC_SKILL_SET_NAME_CHARS: '12', ACC_SKILL_SET_MAX_STEPS: '2' });
    const base = `/api/projects/${projectId}/skill-sets`;
    const plan = await app.json<SkillSetPlan>(`${base}/plan`, { method: 'POST', body: { skills: [id['page-audit'], id['market-research']] } });
    expect(plan.body.steps.map((s) => s.name)).toEqual(['market-research', 'page-audit']);
    expect((await app.json(`${base}/plan`, { method: 'POST', body: { skills: Object.values(id) } })).status).toBe(400);
    expect((await app.json(`${base}/plan`, { method: 'POST', body: { skills: [] } })).status).toBe(400);

    const put = (name: string, skills: string[]) => app.json<SkillSetsResponse>(`${base}/${encodeURIComponent(name)}`, { method: 'PUT', body: { skills } });
    const saved = await put('Look  first', [id['market-research'], id['page-audit']]);
    expect(saved.body).toMatchObject({ nameChars: 12, maxSteps: 2, sets: [{ name: 'Look first', skills: [id['market-research'], id['page-audit']] }] });
    expect((await put('LOOK FIRST', [id['page-audit']])).body.sets).toMatchObject([{ name: 'LOOK FIRST', skills: [id['page-audit']] }]);
    expect((await put('Another', [id['page-audit']])).status).toBe(409);
    expect((await put('A name too long', [id['page-audit']])).status).toBe(400);
    expect((await put('   ', [id['page-audit']])).status).toBe(400);
    expect((await put('Other', ['not-a-skill'])).status).toBe(409);

    expect((await app.json(`${base}/look%20first`, { method: 'DELETE' })).body).toMatchObject({ sets: [] });
    expect((await app.json(`${base}/look%20first`, { method: 'DELETE' })).status).toBe(404);
  });

  it('keep a set whose skill has since gone, and the plan names what is missing', async () => {
    const { app, projectId, id, lib } = await setUp();
    const base = `/api/projects/${projectId}/skill-sets`;
    await app.json(`${base}/${encodeURIComponent('بحث ثم بناء')}`, { method: 'PUT', body: { skills: [id['market-research'], id['implement-feature']] } });
    fs.rmSync(path.join(lib, 'implement-feature'), { recursive: true, force: true });
    app.services.library.refresh();
    const listed = await app.json<SkillSetsResponse>(base);
    expect(listed.body.sets).toMatchObject([{ name: 'بحث ثم بناء', skills: [id['market-research'], id['implement-feature']] }]);
    const plan = await app.json<SkillSetPlan>(`${base}/plan`, { method: 'POST', body: { skills: listed.body.sets[0].skills } });
    expect(plan.body).toMatchObject({ steps: [{ name: 'market-research' }], missing: [id['implement-feature']] });
  });
});
