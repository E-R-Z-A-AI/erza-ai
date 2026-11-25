import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { KnowledgeIndexState, KnowledgeResponse, Project } from '../../contracts/api.ts';
import type { KnowledgeSearchResponse } from '../../contracts/api.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { docx, generateCorpus, pptx, searchApi, xlsx, zip } from '../support/knowledge.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const temp = (prefix: string) => { const d = tempDir(prefix); dirs.push(d); return d; };

const write = (root: string, rel: string, data: string | Buffer) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };

async function generalProject(env: Record<string, string> = {}) {
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ...env }, [], temp('kdata'));
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'بحث السوق / Market research' } })).body.project;
  const call = searchApi(app);
  const search = async (q: string, extra = '') => (await call<KnowledgeSearchResponse>(`/api/projects/${project.id}/knowledge/search?q=${encodeURIComponent(q)}${extra}`)).body;
  const reindex = async () => (await call<KnowledgeIndexState>(`/api/projects/${project.id}/knowledge/reindex`, 'POST')).body;
  return { app, project, root: project.path, call, search, reindex };
}
const paths = (r: KnowledgeSearchResponse) => r.hits.map((h) => h.path);
const marked = (h: { snippet: string; marks: [number, number][] }) => h.marks.map(([a, b]) => h.snippet.slice(a, b));

describe('knowledge search over a project\'s own documents', () => {
  it('keeps answering other requests while a large folder is indexed for the first time', async () => {
    const { root, search, app } = await generalProject();
    generateCorpus(root, 1_500, 2_000);
    let indexing = true;
    const first = search('unique7marker').finally(() => { indexing = false; });
    const projects = await app.json<{ projects: unknown[] }>('/api/projects');
    expect(projects.status).toBe(200);
    expect(indexing).toBe(true);
    expect((await first).hits.map((h) => h.path)).toEqual(['folder-7/note-7.md']);
  }, 120_000);

  it('finds Arabic, English and mixed queries across spelling variants, with marked snippets', async () => {
    const { root, search, project, app } = await generalProject();
    write(root, 'notes/خطة-العمل.md', '# خطة العمل\n\nتقرير الميزانيّة لعام ٢٠٢٦ يحدد أولويات الإدارة.\n\nThe budget review is due in March.\n');
    write(root, 'notes/vendors.txt', 'Vendor comparison: three suppliers, delivery times and prices.\n');
    write(root, 'data/q3.csv', 'quarter,owner\nQ3,Sara\n');
    write(root, 'notes/said.txt', 'She said the plan was fine.\n');

    const arabic = await search('الميزانية');
    expect(paths(arabic)).toEqual(['notes/خطة-العمل.md']);
    expect(arabic.hits[0]).toMatchObject({ type: 'md', location: 'line 3', origin: { kind: 'recent' } });
    expect(marked(arabic.hits[0])).toEqual(['الميزانيّة']);

    expect(paths(await search('ميزانيه'))).toEqual(['notes/خطة-العمل.md']);
    expect(paths(await search('اداره'))).toEqual(['notes/خطة-العمل.md']);
    expect(paths(await search('2026'))).toEqual(['notes/خطة-العمل.md']);

    const mixed = await search('budget الميزانية vendor');
    expect(paths(mixed)[0]).toBe('notes/خطة-العمل.md');
    expect(mixed.hits.map((h) => [h.path, h.partial])).toEqual([['notes/خطة-العمل.md', false], ['notes/vendors.txt', true]]);
    expect(mixed.total).toBe(2);
    expect(mixed.index).toMatchObject({ files: 4, skippedTotal: 0 });

    expect(paths(await search('Q3'))).toEqual(['data/q3.csv']);
    expect(paths(await search('ai'))).toEqual([]);
    expect(paths(await search('vendors'))).toEqual(['notes/vendors.txt']);
    // An identifier is one term: its parts alone ("api", "key") are not a match for it.
    write(root, 'notes/api.md', 'Each API key has a rate limit.\n');
    expect(paths(await search('OPENAI_API_KEY'))).toEqual([]);
    expect(paths(await search('rate limit'))).toEqual(['notes/api.md']);
    // Only file types the preview would open are read: an unknown extension, even one named like an object key, is not.
    write(root, 'notes/odd.constructor', 'olive harvest dates\n');
    expect(paths(await search('olive harvest'))).toEqual([]);
    write(root, 'notes/.npmrc', '//registry.npmjs.org/:_authToken=npm_abcdefghijklmnopqrstuvwxyz0123456789\n');
    write(root, 'notes/registry.md', 'The registry token: _authToken=npm_abcdefghijklmnopqrstuvwxyz0123456789\n');
    const registry = await search('registry');
    expect(paths(registry)).toEqual(['notes/registry.md']);
    expect(JSON.stringify(registry)).not.toContain('npm_abcdefghij');

    // The index lives in the app's data folder; the project folder holds only what the person put there.
    expect(fs.existsSync(path.join(app.config.dataDir, 'knowledge', `${project.id}.sqlite`))).toBe(true);
    expect(fs.readdirSync(root).sort()).toEqual(['data', 'notes']);
  });

  it('lists a file whose passage another file already showed as its copy, not as a second hit', async () => {
    const { root, search } = await generalProject();
    write(root, 'deploy/Init-Keys.ps1', '# rotate the signing keys\n$keys = New-Keyring\n');
    write(root, 'backend/scripts/Init-Keys.ps1', '# rotate the signing keys\n$keys = New-Keyring\n');
    write(root, 'notes/keys.md', 'Keyring rotation is planned for May.\n');
    const r = await search('keyring');
    expect(r.hits).toHaveLength(2);
    const copied = r.hits.find((h) => h.copies);
    expect([copied?.path, ...(copied?.copies ?? [])].sort()).toEqual(['backend/scripts/Init-Keys.ps1', 'deploy/Init-Keys.ps1']);
    expect(r.total).toBe(2);
  });

  it('reads Word, Excel and PowerPoint files and says where in them a passage sits', async () => {
    const { root, search } = await generalProject();
    write(root, 'report.docx', docx([{ text: 'Introduction to the study' }, { text: 'الميزانية المقترحة', style: 'Heading1' }, { text: 'تكلفة الحملة الإعلانية ثلاثون ألفاً' }]));
    write(root, 'plan.xlsx', xlsx([{ name: 'Summary', rows: [['Item', 'Total']] }, { name: 'الميزانية', rows: [['Item', 'Cost'], ['Billboards', '12000']] }]));
    write(root, 'deck.pptx', pptx([['Welcome'], ['Launch timeline', 'Riyadh pilot in Q2']]));

    const word = (await search('الحملة')).hits[0];
    expect(word).toMatchObject({ path: 'report.docx', type: 'docx', location: 'section الميزانية المقترحة' });
    expect((await search('introduction')).hits[0].location).toBe('paragraph 1');
    expect((await search('billboards')).hits[0]).toMatchObject({ path: 'plan.xlsx', location: 'sheet الميزانية, row 2' });
    expect((await search('billboards')).hits[0].snippet).toContain('Billboards | 12000');
    expect((await search('riyadh pilot')).hits[0]).toMatchObject({ path: 'deck.pptx', location: 'slide 2' });
  });

  it('keeps the index up to date as files are edited, added, deleted and renamed', async () => {
    const { root, search, reindex } = await generalProject();
    write(root, 'a.md', 'alpha marketing plan\n');
    write(root, 'b.md', 'beta sales notes\n');
    expect(await reindex()).toMatchObject({ files: 2, added: 2, updated: 0, removed: 0 });
    expect(await reindex()).toMatchObject({ files: 2, added: 0, updated: 0, removed: 0 });

    write(root, 'a.md', 'alpha marketing plan, now with a gamma launch section\n');
    write(root, 'c.md', 'delta hiring notes\n');
    fs.rmSync(path.join(root, 'b.md'));
    fs.renameSync(path.join(root, 'c.md'), path.join(root, 'renamed.md'));
    await new Promise((r) => setTimeout(r, 20));
    expect(paths(await search('gamma'))).toEqual(['a.md']);
    expect(paths(await search('beta'))).toEqual([]);
    expect(paths(await search('delta'))).toEqual(['renamed.md']);
    const state = (await search('alpha')).index;
    expect(state).toMatchObject({ files: 2 });
    expect(await reindex()).toMatchObject({ files: 2, added: 0, updated: 0, removed: 0 });
  });

  it('never returns credential files or secret values, and lists what it skipped with a reason', async () => {
    const { root, search, reindex } = await generalProject({ ACC_KNOWLEDGE_MAX_FILE_BYTES: '2000' });
    write(root, '.env', 'ROADMAP_TOKEN=abcdef123456\n');
    write(root, 'secrets.json', '{"roadmap": "abcdef123456"}\n');
    write(root, 'keys/server.pem', 'roadmap\n');
    write(root, 'setup.md', 'Roadmap setup: password = hunter2hunter2 and key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123\n');
    write(root, 'big.txt', `roadmap ${'x'.repeat(3000)}\n`);
    write(root, 'scan.pdf', '%PDF-1.7 roadmap');
    write(root, 'image.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]));

    const found = await search('roadmap');
    expect(paths(found)).toEqual(['setup.md']);
    expect(found.hits[0].snippet).not.toContain('hunter2hunter2');
    expect(found.hits[0].snippet).not.toContain('sk-ant-api03');
    expect(found.hits[0].snippet).toContain('•••');
    expect(paths(await search('hunter2hunter2'))).toEqual([]);

    const state = await reindex();
    expect(state.skipped).toEqual([
      { path: 'big.txt', reason: 'Larger than the 2 KB limit' },
      { path: 'scan.pdf', reason: 'Could not read this PDF: Invalid PDF structure.' },
    ]);
    expect(state.skippedTotal).toBe(2);
  });

  it('skips damaged, encrypted and bomb-like Office files without failing the rest', async () => {
    const { root, search, reindex } = await generalProject();
    write(root, 'corrupt.docx', Buffer.from('this is not a zip at all, roadmap'));
    write(root, 'bomb.docx', zip([{ name: 'word/document.xml', data: Buffer.alloc(70_000_000, 0x20), declaredSize: 100 }]));
    write(root, 'locked.docx', zip([{ name: 'word/document.xml', data: '<w:p><w:t>roadmap</w:t></w:p>', flags: 1 }]));
    write(root, 'odd.xlsx', zip([{ name: 'xl/workbook.xml', data: '<workbook/>', method: 14 }]));
    write(root, 'fine.md', 'roadmap for the launch\n');
    expect(paths(await search('roadmap'))).toEqual(['fine.md']);
    const reasons = Object.fromEntries((await reindex()).skipped.map((s) => [s.path, s.reason]));
    expect(reasons).toEqual({
      'bomb.docx': 'Could not read this Word document: the content expands beyond the size limit',
      'corrupt.docx': 'Could not read this Word document: not a zip archive',
      'locked.docx': 'Could not read this Word document: the file is encrypted',
      'odd.xlsx': 'Could not read this Excel workbook: unsupported compression method 14',
    });
  });

  it('stays inside the project: links out of it are not followed and requests are validated', async () => {
    const { root, search, call, project } = await generalProject();
    const outside = temp('outside');
    write(outside, 'private.md', 'confidential salary table\n');
    fs.symlinkSync(outside, path.join(root, 'linked'), 'junction');
    write(root, 'public.md', 'public salary policy\n');
    expect(paths(await search('salary'))).toEqual(['public.md']);
    expect(paths(await search('confidential'))).toEqual([]);

    expect((await call(`/api/projects/${project.id}/knowledge/search?q=`)).status).toBe(400);
    expect((await call(`/api/projects/${project.id}/knowledge/search?q=x&limit=abc`)).status).toBe(400);
    expect((await call(`/api/projects/${encodeURIComponent('../x')}/knowledge/search?q=salary`)).status).toBe(404);
    expect((await call('/api/projects/nope/knowledge/index')).status).toBe(404);
    // FTS syntax in the query is searched for as text, never run.
    expect((await call(`/api/projects/${project.id}/knowledge/search?q=${encodeURIComponent('salary" OR NEAR(a b) * -x:"')}`)).status).toBe(200);
    expect((await search('salary', '&limit=1')).hits).toHaveLength(1);
  });

  it('leaves out what the repository ignores, and drops it from the index once it is ignored', async () => {
    const { root, search } = await generalProject();
    execFileSync('git', ['init', '-q'], { cwd: root });
    write(root, 'notes.md', 'okapi field notes\n');
    write(root, 'gen/report.md', 'okapi generated report\n');
    expect(paths(await search('okapi')).sort()).toEqual(['gen/report.md', 'notes.md']);
    write(root, '.gitignore', 'gen/\n');
    expect(paths(await search('okapi'))).toEqual(['notes.md']);
  });

  it('reports an empty index before the first search and the indexed state after', async () => {
    const { root, call, project, search } = await generalProject();
    write(root, 'one.md', 'one note\n');
    expect((await call<KnowledgeIndexState>(`/api/projects/${project.id}/knowledge/index`)).body).toMatchObject({ files: 0, indexedAt: null });
    await search('note');
    expect((await call<KnowledgeIndexState>(`/api/projects/${project.id}/knowledge/index`)).body).toMatchObject({ files: 1, passages: 1 });
  });

  it('hides credentials in the router text of a software project', async () => {
    const app: TestApp = makeApp({}, [], temp('kdata'));
    const root = temp('router');
    write(root, '.agents/ROUTER.md', '# Router\npassword = hunter2hunter2\n');
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
    const body = (await app.json<KnowledgeResponse>(`/api/projects/${project.id}/knowledge`)).body;
    expect(body.entry?.path).toBe('.agents/ROUTER.md');
    expect(body.entry?.text).toContain('password = •••');
    expect(body.entry?.text).not.toContain('hunter2hunter2');
  });

  it('reads AGENTS.md and the handoff files in a kit 2.0 project, which has no router', async () => {
    const app: TestApp = makeApp({}, [], temp('kdata2'));
    const root = temp('kit2');
    write(root, 'AGENTS.md', '# Rules\npassword = hunter2hunter2\n');
    write(root, '.agents/handoff/README.md', '# handoff/\n');
    write(root, '.agents/handoff/payments.md', '---\nstatus: open\nowner: ana\nnext: wire the refund\nupdated: 2026-11-14\n---\nbody\n');
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
    const body = (await app.json<KnowledgeResponse>(`/api/projects/${project.id}/knowledge`)).body;
    expect(body.entry?.path).toBe('AGENTS.md');
    expect(body.entry?.text).not.toContain('hunter2hunter2');
    expect(body.handoff).toEqual([{ id: 'payments', status: 'open', owner: 'ana', next: 'wire the refund', updated: '2026-11-14', stale: false }]);
  });
});
