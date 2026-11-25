import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { InboxResponse, KitNumbersResponse, SchedulesResponse } from '../../contracts/api.ts';
import { claudeFolderOf } from '../../server/src/features/kit-numbers/cost.ts';
import { DocDrafts, WeeklyReports } from '../../server/src/features/kit-numbers/index.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { git, harnessRepo, KIT, kit, removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

const now = () => new Date().toISOString();
const register = async (app: ReturnType<typeof makeApp>, root: string) => (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;

// AGENTS.md names a file that does not exist, so the kit's drift check has one finding; the real module is beside it.
function driftingRepo(prefix: string): string {
  const root = harnessRepo(prefix);
  dirs.push(root);
  fs.mkdirSync(path.join(root, 'src/api/receipt'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/api/receipt/lines.py'), 'lines = []\n');
  fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nThe receipt lines live in `src/api/receipt/gone.py`.\n');
  git(root, 'add', '-A');
  kit(root, 'build-index');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'name the receipt module\n\nCheck: not run (fixture)\nApproved-by: fixture');
  return root;
}

// The finding as the kit writes it: the doc and the line that names the gone file.
const goneAt = (root: string) => `\`AGENTS.md:${fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').split(/\r?\n/).findIndex((l) => l.includes('gone.py')) + 1}\``;

describe('the kit\'s numbers, cost per session and drift drafts', () => {
  it('reads each project\'s kit metrics and costs its sessions from ccusage, placed by where they ran', async () => {
    const root = harnessRepo('numbers');
    const data = tempDir('numbers-sources');
    dirs.push(root, data);
    fs.mkdirSync(path.join(root, '.agents/metrics'), { recursive: true });
    const t0 = new Date(Date.now() - 60_000).toISOString();
    fs.writeFileSync(path.join(root, '.agents/metrics/events.jsonl'), [
      { time: t0, hook: 'completion-gate', decision: 'block', root: root.replace(/\\/g, '/') },
      { time: now(), hook: 'check', decision: 'passed', command: 'git --version', exit: 0, seconds: 1, root: root.replace(/\\/g, '/') },
    ].map((e) => JSON.stringify(e)).join('\n'));
    fs.mkdirSync(path.join(data, 'claude', claudeFolderOf(root)), { recursive: true });
    fs.writeFileSync(path.join(data, 'claude', claudeFolderOf(root), 'sess-1.jsonl'), '');
    const cli = path.join(data, 'fake-ccusage.mjs');
    const row = (period: string, agent: string, cost: number) => ({ agent, period, totalCost: cost, inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheCreationTokens: 4, modelsUsed: ['m'], metadata: { lastActivity: now() } });
    fs.writeFileSync(cli, `if (!process.argv.includes('--json')) process.exit(3);\nconsole.log(${JSON.stringify(JSON.stringify({ session: [row('sess-1', 'claude', 1.25), row('elsewhere', 'claude', 9)], totals: {} }))});\n`);
    const app = makeApp({ ACC_KIT_DIR: KIT, ACC_COST_CLI: cli, ACC_CLAUDE_PROJECTS_DIR: path.join(data, 'claude') });
    const id = await register(app, root);

    const res = await app.json<KitNumbersResponse>('/api/kit-numbers');
    expect(res.status).toBe(200);
    expect(res.body.costProblem).toBeNull();
    expect(res.body.unassignedSessions).toBe(1);
    const p = res.body.projects.find((x) => x.projectId === id)!;
    expect(p.problem).toBeNull();
    expect(p.events).toMatchObject({ gateBlocks: 1, blocksThenPassed: 1, checks: 1, checksPassed: 1 });
    expect(p.git?.commits).toBeGreaterThan(0);
    expect(p.cost).toMatchObject({ totalUsd: 1.25, sessions: [expect.objectContaining({ id: 'sess-1', agent: 'claude' })] });
    const only = await app.json<KitNumbersResponse>(`/api/kit-numbers?projectId=${id}`);
    expect(only.body.projects.map((x) => x.projectId)).toEqual([id]);
    const other = await app.json<KitNumbersResponse>('/api/kit-numbers?projectId=no-such-project');
    expect(other.body.projects).toEqual([]);
  });

  it('runs the drift check as a schedule job and offers the report in the inbox, settled through the kit', async () => {
    const root = driftingRepo('drift-job');
    const app = makeApp({ ACC_KIT_DIR: KIT, ACC_LADDER_ENVELOPE: '0' });
    const id = await register(app, root);
    const made = await app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: id, title: 'Weekly drift', job: 'kit-drift', cadence: { kind: 'daily', at: '08:00', days: [1] } } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const schedule = made.body.schedules[0];
    expect(schedule).toMatchObject({ job: 'kit-drift', providerId: '', connections: [] });
    expect((await app.json(`/api/schedules/${schedule.id}/run`, { method: 'POST' })).status).toBe(202);
    const run = await waitFor(async () => (await app.json<SchedulesResponse>('/api/schedules')).body.schedules[0].runs[0]);
    expect(run.outcome, run.summary).toBe('passed');
    expect(run.summary).toMatch(/\d+ drift finding\(s\) since \d{4}-/);
    expect(run.summary).toMatch(/No chat model is set up/);
    expect((await app.json<SchedulesResponse>('/api/schedules')).body.schedules[0].trust).not.toBeNull();

    const inbox = await app.json<InboxResponse>('/api/inbox');
    const item = inbox.body.items.find((i) => i.kind === 'proposal')!;
    expect(item.title).toMatch(/^Docs that may no longer match the code/);
    expect(item.action).toMatchObject({ method: 'POST', path: `/api/projects/${id}/kit-proposals/accept` });
    const accepted = await app.json<{ ok: boolean; by: string }>(item.action!.path, { method: 'POST', body: item.action!.body });
    expect(accepted.body).toMatchObject({ ok: true, by: 'fixture' });
    const file = path.basename(String(item.action!.body!.file));
    expect(fs.existsSync(path.join(root, '.agents/proposals/accepted', file))).toBe(true);
    expect((await app.json(`/api/projects/${id}/kit-proposals/accept`, { method: 'POST', body: { file: '../../AGENTS.md' } })).status).toBe(409);
  });

  it('drafts a doc change with the chat model and writes it only on approval, and only over the doc it was drafted from', async () => {
    const root = driftingRepo('drift-draft');
    const app = makeApp({ ACC_KIT_DIR: KIT, ACC_LADDER_ENVELOPE: '0' });
    const id = await register(app, root);
    const asked: string[] = [];
    const chat = { id: 'fake-chat', complete: async (messages: { content: string }[]) => { asked.push(messages[1].content); return `\`\`\`markdown\n${fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').replace('`src/api/receipt/gone.py`', '`src/api/receipt/lines.py`')}\`\`\`` } };
    const drafts = new DocDrafts(app.config, app.store, () => chat);
    const result = await drafts.draft(id, root, { since: '7 days ago', docs: [], findings: [`${goneAt(root)} names \`src/api/receipt/gone.py\`, which does not exist.`], written: null });
    expect(result).toEqual({ drafted: 1, skipped: [] });
    expect(asked[0]).toContain('name the receipt module');
    const [draft] = drafts.waiting();
    expect(draft.after).toContain('src/api/receipt/lines.py');
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('gone.py');
    expect((await drafts.draft(id, root, { since: '', docs: [], findings: ['`AGENTS.md` again'], written: null })).skipped[0]).toMatch(/already waiting/);
    // A report only partly drafted is not tied to its drafts, so deciding them never closes the undrafted findings.
    const partial = new DocDrafts(app.config, app.store, () => chat);
    await partial.draft(id, root, { since: '', docs: [], findings: ['`README.md:1` is out of date.', '`docs/missing.md` names a gone file.'], written: '.agents/proposals/inbox/drift-x.md' });
    expect(partial.list().find((d) => d.doc === 'README.md')?.proposalFile ?? 'not drafted').not.toBe('.agents/proposals/inbox/drift-x.md');

    fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nEdited by hand.\n');
    const stale = await app.json<{ draft: { state: string; decidedBy: string } }>(`/api/kit-drafts/${draft.id}/apply`, { method: 'POST' });
    expect(stale.body.draft).toMatchObject({ state: 'stale', decidedBy: 'fixture' });
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('gone.py');

    git(root, 'checkout', '--', 'AGENTS.md');
    await drafts.draft(id, root, { since: '', docs: [], findings: [`${goneAt(root)} names \`src/api/receipt/gone.py\``], written: null });
    const fresh = drafts.waiting()[0];
    const applied = await app.json<{ draft: { state: string } }>(`/api/kit-drafts/${fresh.id}/apply`, { method: 'POST' });
    expect(applied.body.draft.state).toBe('applied');
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('src/api/receipt/lines.py');
    expect((await app.json(`/api/kit-drafts/${fresh.id}/reject`, { method: 'POST' })).status).toBe(409);
  });

  it('drafts through the edit envelope: one unique search per edit, only the target section sent, and a bad reply is a refusal', async () => {
    const root = driftingRepo('drift-envelope');
    const app = makeApp({ ACC_KIT_DIR: KIT });
    const id = await register(app, root);
    const finding = { since: '', docs: [], findings: [`${goneAt(root)} names \`src/api/receipt/gone.py\``], written: null };
    const sent: { user: string; json?: unknown }[] = [];
    const edits = { id: 'edits', complete: async (m: { content: string }[], o?: { json?: unknown }) => { sent.push({ user: m[1].content, json: o?.json }); return JSON.stringify({ edits: [{ path: 'AGENTS.md', search: 'src/api/receipt/gone.py', replace: 'src/api/receipt/lines.py' }] }); } };
    const drafts = new DocDrafts(app.config, app.store, () => edits);
    expect(await drafts.draft(id, root, finding)).toEqual({ drafted: 1, skipped: [] });
    expect(drafts.waiting()[0]).toMatchObject({ rung: 'local' });
    expect(drafts.waiting()[0].after).toContain('src/api/receipt/lines.py');
    expect(sent[0].json).toBeTruthy();
    const talk = { id: 'talk', complete: async () => 'Sure, here is the fix.' };
    const other = makeApp({ ACC_KIT_DIR: KIT });
    const refused = await new DocDrafts(other.config, other.store, () => talk).draft(id, root, finding);
    expect(refused.drafted).toBe(0);
    expect(refused.skipped[0]).toMatch(/not the JSON edits/);
  });

  it("keeps the doc's line endings, refuses a reply cut off at the token limit, and leaves the doc as it was when the write fails", async () => {
    const root = driftingRepo('drift-safety');
    const app = makeApp({ ACC_KIT_DIR: KIT, ACC_LADDER_ENVELOPE: '0' });
    const id = await register(app, root);
    const file = path.join(root, 'AGENTS.md');
    const CRLF = '\r\n';
    const lf = () => fs.readFileSync(file, 'utf8').replaceAll(CRLF, '\n');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\r?\n/g, CRLF));
    const finding = { since: '', docs: [], findings: [`${goneAt(root)} names \`src/api/receipt/gone.py\``], written: null };
    const same = { id: 'same', complete: async () => lf() };
    expect((await new DocDrafts(app.config, app.store, () => same).draft(id, root, finding)).skipped[0]).toMatch(/nothing to change/);
    const cut = { id: 'cut', complete: async (_m: unknown, o?: { whole?: boolean }) => { if (o?.whole) throw new Error('The model stopped at its token limit, so its reply is incomplete.'); return '# half'; } };
    expect((await new DocDrafts(app.config, app.store, () => cut).draft(id, root, finding)).skipped[0]).toMatch(/token limit/);
    const guess = { id: 'guess', complete: async () => lf().replace('src/api/receipt/gone.py', 'src/api/receipt.py') };
    const guessed = await new DocDrafts(app.config, app.store, () => guess).draft(id, root, finding);
    expect(guessed.drafted).toBe(0);
    expect(guessed.skipped.join(' ')).toContain('names `src/api/receipt.py`, which does not exist');
    const trims = { id: 'trims', complete: async () => lf().replace('gone.py', 'lines.py').replace(/^# .*\n/, '') };
    const trimmed = await new DocDrafts(app.config, app.store, () => trims).draft(id, root, finding);
    expect(trimmed.skipped.join(' ')).toMatch(/also removes line\(s\) 1, which no finding names/);
    // A stale-doc finding names no line; a model that answers with a summary of the doc is still refused.
    const summary = { id: 'summary', complete: async () => 'This document provides a comprehensive guide.\n\n### Part A\n- Install everything.\n' };
    const stale = { since: '', docs: [], findings: ['`AGENTS.md` (scope `harness`) last changed long ago; its code changed since.'], written: null };
    const summarised = await new DocDrafts(app.config, app.store, () => summary).draft(id, root, stale);
    expect(summarised.skipped.join(' ')).toMatch(/rewrites \d+% of its lines, more than an update needs/);

    const fix = { id: 'fix', complete: async () => lf().replace('gone.py', 'lines.py') };
    const drafts = new DocDrafts(app.config, app.store, () => fix);
    await drafts.draft(id, root, finding);
    const [draft] = drafts.waiting();
    expect(draft.after).toContain(`lines.py\`.${CRLF}`);
    expect(draft.after.replaceAll(CRLF, '').includes('\n')).toBe(false);
    const bytes = fs.readFileSync(file);
    fs.chmodSync(file, 0o444);
    const failed = await app.json(`/api/kit-drafts/${draft.id}/apply`, { method: 'POST' });
    fs.chmodSync(file, 0o644);
    if (process.platform === 'win32') {
      expect(failed.status).toBe(409);
      expect(fs.readFileSync(file).equals(bytes)).toBe(true);
      expect(fs.readdirSync(root).filter((f) => f.includes('erza-draft'))).toEqual([]);
      expect(drafts.get(draft.id).state).toBe('waiting');
    }
  });

  it("writes the weekly report from git and the kit's numbers with the chat model, and keeps it in ERZA's own folder", async () => {
    const root = driftingRepo('weekly');
    const app = makeApp({ ACC_KIT_DIR: KIT, ACC_WEEKLY_REPORT_KEEP: '1' });
    const id = await register(app, root);
    const facts: string[] = [];
    const chat = { id: 'cheap-model', complete: async (messages: { content: string }[]) => { facts.push(messages[1].content); return ' Two commits. '; } };
    const weekly = new WeeklyReports(app.config, app.store, () => chat, app.services.kit.numbers);
    const project = app.registry.require(id);
    await weekly.write(project);
    const report = await weekly.write(project);
    expect(report).toMatchObject({ projectId: id, model: 'cheap-model', text: 'Two commits.' });
    expect(JSON.parse(facts[0])).toMatchObject({ commits: expect.arrayContaining([expect.stringContaining('name the receipt module')]), kit: { events: expect.any(Object) } });
    expect(weekly.list(id)).toHaveLength(1);
    expect(fs.existsSync(path.join(root, '.agents/weekly-reports.json'))).toBe(false);
    await expect(new WeeklyReports(app.config, app.store, () => null, app.services.kit.numbers).write(project)).rejects.toThrow(/No chat model/);
  });
});
