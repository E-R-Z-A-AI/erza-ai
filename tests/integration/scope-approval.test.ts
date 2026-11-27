import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import type { BoardActor, BoardCard } from '../../contracts/board.ts';
import type { InboxResponse } from '../../contracts/api.ts';
import type { ScopeApproved, ScopeRequestResponse } from '../../contracts/scope-approval.ts';
import { runWorkflowArgs } from '../../server/src/features/harness/index.ts';
import { gitRunner } from '../../server/src/features/isolation/index.ts';
import { ScopeApprovals } from '../../server/src/features/scope-approval/index.ts';
import { findKitTask } from '../../server/src/features/tasks/kit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import type { ProcessResult } from '../../server/src/shared/process.ts';
import { Store } from '../../server/src/shared/store.ts';
import { makeApp } from '../support/app.ts';
import { git, harnessRepo, plainRepo, tempDir } from '../support/fixture.ts';

const REF = 'S-007/T-014';
const FOLDER = '.agents/tasks/S-007-x/T-014-roles';
const REQUEST = `state: blocked. This task needs two things:

1. **\`src/Modules/Identity/Modules.Identity.csproj\`** needs a project reference. Please add this path to \`contract.json\` \`writes\`.
2. \`.agents/harness/scopes.json\` would be easier to edit, and \`/etc/hosts\` too.`;
const CONTRACT_JSON = '{\n  "writes": [\n    "src/Tests/**"\n  ],\n  "accept": [\n    "git --version"\n  ]\n}\n';
const contractMd = (state: string) => `---\nid: T-014\nscope: S-007\ntitle: Branch roles\nstate: ${state}\nowner: dana\n---\n\n## Goal\nx\n\n## Acceptance\n- works\n`;
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const exited = (exitCode: number, stderr = ''): ProcessResult => ({ outcome: 'exited', exitCode, stdout: '', stderr, durationMs: 1, truncated: false });

function kitRepo(request = REQUEST, installed = false) {
  const repo = installed ? harnessRepo('scope-approval') : plainRepo('scope-approval');
  write(path.join(repo, FOLDER, 'PROMPT.md'), 'x');
  write(path.join(repo, FOLDER, 'CONTRACT.md'), contractMd('ready'));
  write(path.join(repo, FOLDER, 'contract.json'), CONTRACT_JSON);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'task');
  const base = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  const branch = 'card/run-aaaaaaaa-bbbbbbbb';
  git(repo, 'checkout', '-q', '-b', branch);
  write(path.join(repo, FOLDER, 'CONTRACT.md'), contractMd('blocked'));
  write(path.join(repo, FOLDER, 'REPORT.md'), `# Report\n\n## Scope request\n${request}\n\n## Measures\n- tokens: none\n`);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'agent blocked');
  git(repo, 'checkout', '-q', base);
  return { repo, base, branch };
}

function service(repo: string, kitExit: number | 'real' = 0) {
  const config = loadConfig({ ACC_DATA_DIR: tempDir('scope-data') });
  const card: BoardCard = {
    id: 'card-1', projectId: 'p1', number: 1, kind: 'card', doneWhen: null, nonCode: false, title: 'Branch roles', description: '', status: 'blocked', priority: 'medium', labels: [], assignee: null,
    criteria: [], blockedBy: [], parentId: null, links: { files: [], branch: null, task: REF, spec: null }, budgetUsd: null, blockedReason: 'stuck', position: 1, sessionIds: [], version: 3,
    createdAt: '2026-11-27T10:00:00Z', updatedAt: '2026-11-27T11:00:00Z', doneAt: null,
  };
  const moved: string[] = [];
  const comments: { text: string; by: BoardActor }[] = [];
  const audits: { action: string; outcome?: string }[] = [];
  const kitCalls: string[][] = [];
  const limits = { fileChars: config.fileLimitChars, tasksMax: config.boardKitTasksMax, criteriaMax: config.boardCriteriaMax, criterionChars: config.boardCriterionChars, reasonChars: config.boardKitReasonChars };
  const approvals = new ScopeApprovals({
    config, store: new Store(config.dataDir), git: gitRunner(config), audit: (n) => { audits.push(n); },
    kit: async (cwd, args, ms) => { kitCalls.push(args); return kitExit === 'real' ? runWorkflowArgs(config, cwd, args, ms) : exited(kitExit, kitExit ? 'task check: contract.json is wrong' : ''); },
    project: () => ({ path: repo, name: 'demo' }), projects: () => [{ id: 'p1', name: 'demo' }],
    board: {
      list: async () => [card], get: async (_p, id) => (id === card.id ? card : null),
      settle: async (_p, _id, to) => { moved.push(to); card.status = to; return card; }, comment: async (_p, _id, text, by) => { comments.push({ text, by }); },
    },
    task: (_id, ref) => findKitTask(repo, ref, limits), sessionBranches: () => [],
  });
  return { approvals, card, moved, comments, audits, kitCalls, config };
}

const head = (repo: string) => git(repo, 'rev-parse', 'HEAD').trim();
const clean = (repo: string) => git(repo, 'status', '--porcelain').trim() === '';

describe('a blocked card with a scope request', () => {
  it('shows the task, the agent reason, each path with its verdict and the exact change', async () => {
    const { repo, branch } = kitRepo();
    const s = service(repo);
    const r = (await s.approvals.request('p1', s.card))!;
    expect(r).toMatchObject({ ref: REF, taskTitle: 'Branch roles', branch, blocker: null, writesBefore: ['src/Tests/**'] });
    expect(r.reason).toContain('needs a project reference');
    expect(r.paths).toEqual([
      { path: 'src/Modules/Identity/Modules.Identity.csproj', ok: true, why: null },
      { path: '.agents/harness/scopes.json', ok: false, why: expect.stringContaining('never be allowed') },
      { path: '/etc/hosts', ok: false, why: 'outside the project' },
    ]);
    expect(r.diff).toContain('+   "src/Modules/Identity/Modules.Identity.csproj"');
    expect(r.diff).not.toContain('scopes.json');
  });

  it('is not a request for a card that is not blocked or for a task whose branch is not blocked', async () => {
    const { repo } = kitRepo();
    const s = service(repo);
    expect(await s.approvals.request('p1', { ...s.card, status: 'todo' })).toBeNull();
    const quiet = kitRepo('None.');
    expect(await service(quiet.repo).approvals.request('p1', s.card)).toBeNull();
  });

  it('approve widens contract.json, records a dated line, runs the kit check, commits on the base branch and moves the card to To do', async () => {
    const { repo, base } = kitRepo();
    const s = service(repo);
    const before = head(repo);
    const out = await s.approvals.approve('p1', s.card.id, undefined);
    expect(out).toMatchObject({ ref: REF, branch: base, paths: ['src/Modules/Identity/Modules.Identity.csproj'] });
    expect(s.kitCalls).toEqual([['tasks', 'check']]);
    expect(JSON.parse(fs.readFileSync(path.join(repo, FOLDER, 'contract.json'), 'utf8')).writes).toEqual(['src/Tests/**', 'src/Modules/Identity/Modules.Identity.csproj']);
    expect(fs.readFileSync(path.join(repo, FOLDER, 'contract.json'), 'utf8')).toContain('"accept": [\n    "git --version"\n  ]');
    const record = fs.readFileSync(path.join(repo, s.config.scopeDecisionsFile), 'utf8');
    expect(record).toMatch(/- \d{4}-\d{2}-\d{2}: S-007\/T-014 may also write `src\/Modules\/Identity\/Modules.Identity.csproj`/);
    expect(head(repo)).not.toBe(before);
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(base);
    const message = git(repo, 'log', '-1', '--format=%B');
    expect(message).toContain('Approve scope request for S-007/T-014: src/Modules/Identity/Modules.Identity.csproj');
    expect(message).toMatch(/^Approved-by: .+ \(via ERZA\)$/m);
    expect(git(repo, 'show', '--stat', '--format=', 'HEAD')).toMatch(/scope-approvals\.md[\s\S]*contract\.json/);
    expect(clean(repo)).toBe(true);
    expect(s.moved).toEqual(['todo']);
    expect(s.comments[0].text).toContain(`commit ${out.commit} on ${base}`);
    expect(s.comments[0].by).toEqual({ kind: 'person' });
    expect(s.audits.map((a) => a.action)).toContain('scope request approved');
  });

  it('appends to the record on the second approval instead of rewriting it', async () => {
    const { repo } = kitRepo();
    const s = service(repo);
    await s.approvals.approve('p1', s.card.id, undefined);
    s.card.status = 'blocked';
    git(repo, 'checkout', '-q', 'card/run-aaaaaaaa-bbbbbbbb');
    write(path.join(repo, FOLDER, 'REPORT.md'), '## Scope request\nalso `src/Other/Thing.cs`\n');
    git(repo, 'commit', '-qam', 'again');
    git(repo, 'checkout', '-q', '-');
    s.card.version = 4;
    await s.approvals.approve('p1', s.card.id, undefined);
    expect(fs.readFileSync(path.join(repo, s.config.scopeDecisionsFile), 'utf8').match(/^- \d{4}/gm)).toHaveLength(2);
  });

  it('refuses on a dirty tree, naming why, and writes and commits nothing', async () => {
    const { repo } = kitRepo();
    write(path.join(repo, 'README.md'), 'edited\n');
    const s = service(repo);
    const before = head(repo);
    expect((await s.approvals.request('p1', s.card))!.blocker).toMatch(/uncommitted changes/);
    await expect(s.approvals.approve('p1', s.card.id, undefined)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/uncommitted changes/) });
    expect(head(repo)).toBe(before);
    expect(fs.readFileSync(path.join(repo, FOLDER, 'contract.json'), 'utf8')).toBe(CONTRACT_JSON);
    expect(s.moved).toEqual([]);
    expect(s.kitCalls).toEqual([]);
  });

  it('refuses when the project folder is on a card branch', async () => {
    const { repo, branch } = kitRepo();
    git(repo, 'checkout', '-q', branch);
    const s = service(repo);
    await expect(s.approvals.approve('p1', s.card.id, undefined)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('card branch') });
  });

  it('takes everything back when the kit check fails: the same commit, the same files, a clean tree, the card still blocked', async () => {
    const { repo } = kitRepo();
    const s = service(repo, 1);
    const before = head(repo);
    await expect(s.approvals.approve('p1', s.card.id, undefined)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('task check failed') });
    expect(head(repo)).toBe(before);
    expect(fs.readFileSync(path.join(repo, FOLDER, 'contract.json'), 'utf8')).toBe(CONTRACT_JSON);
    expect(fs.existsSync(path.join(repo, s.config.scopeDecisionsFile))).toBe(false);
    expect(clean(repo)).toBe(true);
    expect(s.moved).toEqual([]);
    expect(s.audits.at(-1)).toMatchObject({ action: 'scope approval refused' });
  });

  it('takes everything back when the commit is refused, for example by the repository hook', async () => {
    const { repo } = kitRepo();
    write(path.join(repo, '.git/hooks/commit-msg'), '#!/bin/sh\nexit 1\n');
    const s = service(repo);
    const before = head(repo);
    await expect(s.approvals.approve('p1', s.card.id, undefined)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('refused the commit') });
    expect(head(repo)).toBe(before);
    expect(clean(repo)).toBe(true);
    expect(fs.readFileSync(path.join(repo, FOLDER, 'contract.json'), 'utf8')).toBe(CONTRACT_JSON);
  });

  it('never approves a refused path or one the agent did not ask for, even when the caller names it', async () => {
    const { repo } = kitRepo();
    const s = service(repo);
    for (const bad of ['.agents/harness/scopes.json', '/etc/hosts', 'src/NotAsked.cs', '../x']) {
      await expect(s.approvals.approve('p1', s.card.id, [bad])).rejects.toMatchObject({ status: 400 });
    }
    expect(clean(repo)).toBe(true);
    expect(s.moved).toEqual([]);
  });

  it('decline changes nothing in the repository, comments the reason, leaves the card blocked and hides the request until the agent asks again', async () => {
    const { repo } = kitRepo();
    const s = service(repo);
    const before = head(repo);
    await s.approvals.decline('p1', s.card.id, 'Use the existing module instead.');
    expect(head(repo)).toBe(before);
    expect(clean(repo)).toBe(true);
    expect(s.card.status).toBe('blocked');
    expect(s.moved).toEqual([]);
    expect(s.comments[0].text).toContain('Use the existing module instead.');
    expect(await s.approvals.request('p1', s.card)).toBeNull();
    expect(s.audits.map((a) => a.action)).toContain('scope request declined');
  });

  it('lists only open requests for the inbox', async () => {
    const { repo } = kitRepo();
    const s = service(repo);
    expect((await s.approvals.all()).map((r) => r.ref)).toEqual([REF]);
    await s.approvals.decline('p1', s.card.id, '');
    expect(await s.approvals.all()).toEqual([]);
  });
});

describe('with the real kit', () => {
  it('passes the kit task check and commits', async () => {
    const { repo } = kitRepo(REQUEST, true);
    const s = service(repo, 'real');
    const out = await s.approvals.approve('p1', s.card.id, undefined);
    expect(out.commit).toMatch(/^[0-9a-f]{7,}$/);
    expect(clean(repo)).toBe(true);
  }, 180_000);

  it('takes the change back when the kit task check fails on the repository as it stands', async () => {
    const { repo } = kitRepo(REQUEST, true);
    write(path.join(repo, FOLDER, 'CONTRACT.md'), contractMd('ready').replace('owner: dana', 'owner: dana\nneeds: [T-999]'));
    git(repo, 'commit', '-qam', 'dangling need');
    const s = service(repo, 'real');
    const before = head(repo);
    await expect(s.approvals.approve('p1', s.card.id, undefined)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('task check failed') });
    expect(head(repo)).toBe(before);
    expect(clean(repo)).toBe(true);
    expect(fs.readFileSync(path.join(repo, FOLDER, 'contract.json'), 'utf8')).toBe(CONTRACT_JSON);
  }, 180_000);
});

describe('through the app', () => {
  it('reaches the inbox and the card, and only the page on this computer can approve', async () => {
    const { repo } = kitRepo(REQUEST, true);
    const app = makeApp({ ACC_BOARD_KIT_AUTO: '1', ACC_BOARD_KIT_AUTO_MS: '1', ACC_ISOLATION_DIR: path.join(tempDir('scope-wt'), 'copies') });
    try {
      const projectId = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: repo } })).body.project.id;
      const board = `/api/projects/${projectId}/board`;
      const card = (await app.json<{ cards: BoardCard[] }>(`${board}/cards`)).body.cards.find((c) => c.links.task === REF)!;
      expect((await app.json(`${board}/cards/${card.id}/move`, { method: 'POST', body: { status: 'blocked', reason: 'stuck' } })).status).toBeLessThan(300);
      const scope = `${board}/cards/${card.id}/scope-request`;

      const found = (await app.json<ScopeRequestResponse>(scope)).body.request!;
      expect(found.ref).toBe(REF);
      expect(found.paths.filter((p) => p.ok).map((p) => p.path)).toEqual(['src/Modules/Identity/Modules.Identity.csproj']);

      const inbox = (await app.json<InboxResponse>('/api/inbox')).body.items.find((i) => i.id.startsWith('scope-request:'))!;
      expect(inbox).toMatchObject({ kind: 'approval', projectId, action: null, dismiss: null, open: { view: 'inbox', focus: `scope-request:${card.id}` } });

      const before = head(repo);
      expect((await app.json(`${scope}/approve`, { method: 'POST', body: {}, token: app.token })).status).toBe(403);
      expect((await app.json(`${scope}/approve`, { method: 'POST', body: {}, token: null })).status).toBe(401);
      expect(head(repo)).toBe(before);

      const approved = await app.json<ScopeApproved & { error?: string }>(`${scope}/approve`, { method: 'POST', body: {} });
      expect(approved.status, approved.body.error).toBe(200);
      expect(head(repo)).not.toBe(before);
      const after = (await app.json<{ card: BoardCard }>(`${board}/cards/${card.id}`)).body.card;
      expect(after.status).toBe('todo');
      expect((await app.json<ScopeRequestResponse>(scope)).body.request).toBeNull();
      expect((await app.json<InboxResponse>('/api/inbox')).body.items.some((i) => i.id.startsWith('scope-request:'))).toBe(false);
    } finally { await app.services.databases.close(); }
  }, 120_000);
});
