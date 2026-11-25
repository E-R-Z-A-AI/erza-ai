// The doc-draft path end to end with the configured chat model, not a fake: a kit-drift schedule job drafts a doc
// change, the inbox offers it, approval writes it and names who approved, a doc edited since is never overwritten, and
// a write that fails leaves the doc as it was. Not part of vitest: it calls the real model, on a fixture repository.
// node tests/support/drafts-live.ts   (reads the chat model from ERZA's own settings; writes only to temp folders)
import fs from 'node:fs';
import path from 'node:path';
import type { InboxResponse, KitDocDraft, SchedulesResponse } from '../../contracts/api.ts';
import '../../server/src/load-env.ts';
import { inventedPaths } from '../../server/src/features/kit-numbers/drafts.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { makeApp, waitFor } from './app.ts';
import { git, harnessRepo, KIT, kit, tempDir } from './fixture.ts';

const live = loadConfig(process.env);
const dataDir = tempDir('drafts-live');
for (const f of ['models.json', 'api-providers.json']) if (fs.existsSync(path.join(live.dataDir, f))) fs.copyFileSync(path.join(live.dataDir, f), path.join(dataDir, f));
const chatEnv = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => k.startsWith('ACC_MODEL_') && v !== undefined)) as Record<string, string>;
const app = makeApp({ ...chatEnv, ACC_KIT_DIR: KIT }, undefined, dataDir);
const chat = app.services.models.chat();
if (!chat) throw new Error('No chat model is set up in ERZA.');
console.log(`chat model: ${chat.id}`);

const root = harnessRepo('drafts-live');
const doc = path.join(root, 'AGENTS.md');
fs.mkdirSync(path.join(root, 'src/api/receipt'), { recursive: true });
fs.writeFileSync(path.join(root, 'src/api/receipt/lines.py'), 'lines = []\n');
const misname = (file: string) => {
  fs.appendFileSync(doc, `\nThe receipt lines live in \`src/api/receipt/${file}\`.\n`);
  git(root, 'add', '-A');
  kit(root, 'build-index');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', `name the receipt module ${file}\n\nCheck: not run (fixture)\nApproved-by: fixture`);
};
const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
const schedule = (await app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: id, title: 'Drift', job: 'kit-drift', cadence: { kind: 'daily', at: '08:00', days: [1] } } })).body.schedules[0];
const results: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };

// One run of the schedule job; returns the draft it left waiting for AGENTS.md.
async function drift(): Promise<KitDocDraft | null> {
  const before = (await app.json<SchedulesResponse>('/api/schedules')).body.schedules[0].runs.length;
  await app.json(`/api/schedules/${schedule.id}/run`, { method: 'POST' });
  const run = await waitFor(async () => { const runs = (await app.json<SchedulesResponse>('/api/schedules')).body.schedules[0].runs; return runs.length > before ? runs[0] : null; }, 900_000);
  console.log(`  job: ${run.outcome}: ${run.summary}`);
  return (await app.json<{ drafts: KitDocDraft[] }>('/api/kit-drafts')).body.drafts.find((d) => d.state === 'waiting' && d.doc === 'AGENTS.md') ?? null;
}

const lines = (s: string) => s.split(/\r?\n/);
const t0 = performance.now();
misname('gone.py');
const first = await drift();
check('the job drafts a change with the real model', first !== null);
if (first) {
  const inbox = (await app.json<InboxResponse>('/api/inbox')).body.items.find((i) => i.id === `proposal:draft:${first.id}`);
  check('the inbox offers the draft for review', !!inbox && inbox.open?.focus === `kitdraft:${first.id}`, inbox?.title);
  const kept = lines(first.before).filter((l) => lines(first.after).includes(l)).length;
  const gone = lines(first.before).filter((l) => !lines(first.after).includes(l));
  const added = lines(first.after).filter((l) => !lines(first.before).includes(l));
  check('the draft keeps the rest of the doc', gone.length <= 2, `${kept}/${lines(first.before).length} lines kept; removed ${JSON.stringify(gone)}; added ${JSON.stringify(added)}`);
  check('the draft fixes the finding with a path that exists', !first.after.includes('gone.py') && inventedPaths(root, first.before, first.after).length === 0, added.join(' | '));
  const applied = await app.json<{ draft: KitDocDraft }>(`/api/kit-drafts/${first.id}/apply`, { method: 'POST' });
  const name = git(root, 'config', 'user.name').trim();
  check('approval writes the draft and names the approver', applied.body.draft?.state === 'applied' && applied.body.draft.decidedBy === name && fs.readFileSync(doc, 'utf8') === first.after, `${applied.body.draft?.state} by ${applied.body.draft?.decidedBy}`);
}

misname('missing.py');
const second = await drift();
check('a second finding is drafted', second !== null);
if (second) {
  const edited = `${fs.readFileSync(doc, 'utf8')}\nA line the owner wrote after the draft.\n`;
  fs.writeFileSync(doc, edited);
  const stale = await app.json<{ draft: KitDocDraft }>(`/api/kit-drafts/${second.id}/apply`, { method: 'POST' });
  check('a doc edited since the draft is not overwritten', stale.body.draft?.state === 'stale' && fs.readFileSync(doc, 'utf8') === edited, stale.body.draft?.problem);
  git(root, 'add', '-A');
  kit(root, 'build-index');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'owner edit\n\nCheck: not run (fixture)\nApproved-by: fixture');
}

const third = await drift();
check('the remaining finding is drafted again', third !== null);
if (third) {
  const bytes = fs.readFileSync(doc);
  fs.chmodSync(doc, 0o444);
  const failed = await app.json<{ error?: string }>(`/api/kit-drafts/${third.id}/apply`, { method: 'POST' });
  fs.chmodSync(doc, 0o644);
  const leftovers = fs.readdirSync(root).filter((f) => f.includes('erza-draft'));
  const still = (await app.json<{ drafts: KitDocDraft[] }>('/api/kit-drafts')).body.drafts.find((d) => d.id === third.id);
  check('a write that fails leaves the doc as it was', failed.status === 409 && fs.readFileSync(doc).equals(bytes) && leftovers.length === 0 && still?.state === 'waiting', `${failed.status} ${failed.body.error ?? ''}`);
  const rejected = await app.json<{ draft: KitDocDraft }>(`/api/kit-drafts/${third.id}/reject`, { method: 'POST' });
  check('a rejection is recorded with who rejected', rejected.body.draft?.state === 'rejected' && !!rejected.body.draft.decidedBy, rejected.body.draft?.decidedBy);
}

console.log(`\n${results.filter((r) => r[1]).length}/${results.length} passed in ${Math.round((performance.now() - t0) / 1000)} s with ${chat.id}`);
process.exit(results.every((r) => r[1]) ? 0 : 1);
