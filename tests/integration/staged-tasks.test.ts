import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runWorkflowArgs } from '../../server/src/features/harness/index.ts';
import { gitRunner } from '../../server/src/features/isolation/index.ts';
import { KitAuto, KitImport, CardStarts } from '../../server/src/features/board/index.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { StagedOpener } from '../../server/src/features/staged-tasks/index.ts';
import { findKitTask, listKitTasks } from '../../server/src/features/tasks/kit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import type { ProcessResult } from '../../server/src/shared/process.ts';
import { boardWorld } from '../support/board.ts';
import { contract, git, harnessRepo, kit, tempDir } from '../support/fixture.ts';

const DONE = 'S-001-x/T-001-base';
const task = (id: string) => `S-001-x/${id}`;

function repo() {
  const root = harnessRepo('staged');
  contract(root, DONE, { id: 'T-001', scope: 'S-001', title: 'Base', state: 'active', owner: 'dana', worktree: root.replaceAll('\\', '/'), writes: '[src/app/**]' });
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'base task');
  kit(root, 'tasks', 'accept', 'S-001/T-001');
  const base = path.join(root, '.agents/tasks', DONE, 'CONTRACT.md');
  fs.writeFileSync(base, fs.readFileSync(base, 'utf8').replace('state: review', 'state: done'));
  const stage = (folder: string, front: Record<string, string>) => {
    const dir = contract(root, folder, front);
    fs.renameSync(path.join(dir, 'CONTRACT.md'), path.join(dir, 'CONTRACT.planned.md'));
    fs.writeFileSync(path.join(dir, 'contract.json'), '{\n  "writes": [\n    "src/x/**"\n  ],\n  "accept": [\n    "git --version"\n  ]\n}\n');
  };
  stage(task('T-002-ready'), { id: 'T-002', scope: 'S-001', title: 'Ready one', state: 'ready', owner: 'dana', needs: '["T-001"]' });
  stage(task('T-003-draft'), { id: 'T-003', scope: 'S-001', title: 'Waits for a decision', state: 'draft', owner: 'dana', needs: '["T-001"]' });
  stage(task('T-004-waits'), { id: 'T-004', scope: 'S-001', title: 'Needs T-002', state: 'ready', owner: 'dana', needs: '["T-001", "T-002"]' });
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'stage tasks');
  return root;
}

function opener(root: string, o: { on?: boolean; kitExit?: 'real' | number; refresh?: (id: string) => Promise<void> } = {}) {
  const config = loadConfig({ ACC_DATA_DIR: tempDir('staged-data'), ACC_STAGED_GIT_RETRIES: '3', ACC_STAGED_GIT_RETRY_MS: '60' });
  const limits = { fileChars: config.fileLimitChars, tasksMax: config.boardKitTasksMax, criteriaMax: config.boardCriteriaMax, criterionChars: config.boardCriterionChars, reasonChars: config.boardKitReasonChars };
  const notes: { title: string; message: string }[] = [];
  const audits: { action: string; outcome?: string }[] = [];
  const exited = (exitCode: number): ProcessResult => ({ outcome: 'exited', exitCode, stdout: '', stderr: 'task check: broken', durationMs: 1, truncated: false });
  const kitExit = o.kitExit ?? 'real';
  const staged = new StagedOpener({
    config, git: gitRunner(config), refresh: o.refresh ?? (async () => {}), audit: (n) => { audits.push(n); }, note: (n) => { notes.push(n); },
    kit: async (cwd, args, ms) => (kitExit === 'real' ? runWorkflowArgs(config, cwd, args, ms) : exited(kitExit)),
    project: () => ({ path: root, ...(o.on === false ? {} : { openStaged: true }) }),
    task: (_id, ref) => findKitTask(root, ref, limits),
  });
  return { staged, notes, audits };
}

const has = (root: string, id: string, file: string) => fs.existsSync(path.join(root, '.agents/tasks', task(id), file));
const head = (root: string) => git(root, 'rev-parse', 'HEAD').trim();

describe('staged tasks open by themselves', () => {
  it('renames only the ready task whose needs are done, checks with the real kit and commits on the base branch', async () => {
    const root = repo();
    const before = head(root);
    const s = opener(root);
    const opened = await s.staged.open('p1');
    expect(s.notes).toEqual([]);
    expect(opened).toEqual(['S-001/T-002']);
    expect(has(root, 'T-002-ready', 'CONTRACT.md')).toBe(true);
    expect(has(root, 'T-002-ready', 'CONTRACT.planned.md')).toBe(false);
    expect(has(root, 'T-003-draft', 'CONTRACT.planned.md')).toBe(true);
    expect(has(root, 'T-004-waits', 'CONTRACT.planned.md')).toBe(true);
    expect(git(root, 'status', '--porcelain').trim()).toBe('');
    expect(git(root, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe('1');
    expect(git(root, 'log', '-1', '--format=%s')).toContain('Open staged kit tasks: S-001/T-002');
    expect(git(root, 'show', '--stat', '--format=', 'HEAD')).not.toMatch(/contract\.json|harness|decisions/);
    expect(s.audits.map((a) => a.action)).toContain('staged tasks opened');
    expect(await s.staged.open('p1')).toEqual([]);
  });

  it('does nothing unless the project turned it on', async () => {
    const root = repo();
    expect(await opener(root, { on: false }).staged.open('p1')).toEqual([]);
    expect(has(root, 'T-002-ready', 'CONTRACT.planned.md')).toBe(true);
  });

  it('never touches a dirty tree or a card branch', async () => {
    const root = repo();
    fs.writeFileSync(path.join(root, 'README.md'), 'changed\n');
    expect(await opener(root).staged.open('p1')).toEqual([]);
    git(root, 'checkout', '-q', '--', 'README.md');
    git(root, 'checkout', '-q', '-b', 'card/ORDE-1-x');
    expect(await opener(root).staged.open('p1')).toEqual([]);
    expect(has(root, 'T-002-ready', 'CONTRACT.planned.md')).toBe(true);
  });

  it('reverts and leaves one note when the kit check fails', async () => {
    const root = repo();
    const before = head(root);
    const s = opener(root, { kitExit: 1 });
    expect(await s.staged.open('p1')).toEqual([]);
    expect(await s.staged.open('p1')).toEqual([]);
    expect(has(root, 'T-002-ready', 'CONTRACT.planned.md')).toBe(true);
    expect(has(root, 'T-002-ready', 'CONTRACT.md')).toBe(false);
    expect(git(root, 'status', '--porcelain').trim()).toBe('');
    expect(head(root)).toBe(before);
    expect(s.notes).toHaveLength(1);
    expect(s.notes[0].message).toContain('task check failed');
  });

  it('keeps going when another git process holds the index lock for a moment', async () => {
    const root = repo();
    const lock = path.join(root, '.git', 'index.lock');
    fs.writeFileSync(lock, '');
    setTimeout(() => fs.rmSync(lock, { force: true }), 90);
    const s = opener(root);
    expect(await s.staged.open('p1')).toEqual(['S-001/T-002']);
    expect(s.notes).toEqual([]);
    expect(git(root, 'status', '--porcelain').trim()).toBe('');
  });

  it('gives one note when the index lock never clears, and leaves the lock and the tree alone', async () => {
    const root = repo();
    const lock = path.join(root, '.git', 'index.lock');
    fs.writeFileSync(lock, '');
    const s = opener(root);
    expect(await s.staged.open('p1')).toEqual([]);
    expect(fs.existsSync(lock)).toBe(true);
    expect(s.notes).toHaveLength(1);
    expect(s.notes[0].message).toContain('index.lock');
    fs.rmSync(lock);
    expect(has(root, 'T-002-ready', 'CONTRACT.planned.md')).toBe(true);
  });

  it('makes the opened task a card the same ready() call can start', async () => {
    const root = repo();
    const w = boardWorld({}, undefined, root);
    try {
      const { config } = w.app;
      const limits = { fileChars: config.fileLimitChars, tasksMax: config.boardKitTasksMax, criteriaMax: config.boardCriteriaMax, criterionChars: config.boardCriterionChars, reasonChars: config.boardKitReasonChars };
      const kitSource = { find: (_id: string, ref: string) => findKitTask(root, ref, limits), list: () => listKitTasks(root, limits) };
      const { board } = w.app.services;
      const auto = new KitAuto({ board, scope: PERSONAL_SCOPE, config, kit: kitSource, audit: () => {}, imports: new KitImport(board.cards, board.db, kitSource, config), generation: () => 1 });
      await auto.sync(w.projectId);
      const starts = new CardStarts({ board, config, kit: kitSource, prefix: () => 'T', uncommitted: async () => 0, capacity: { check: async () => ({ ok: true }) }, audit: () => {}, passMs: 1_000 });
      const base = (await w.call<{ cards: { id: string; links: { task?: string } }[] }>('/cards')).body.cards.find((c) => c.links.task === 'S-001/T-001');
      await w.call(`/cards/${base!.id}/done`, 'POST', {});
      const before = await starts.ready(w.projectId, true);
      const s = opener(root, { refresh: (id) => auto.refresh(id) });
      expect(await s.staged.open(w.projectId)).toEqual(['S-001/T-002']);
      const after = await starts.ready(w.projectId, true);
      const cards = (await w.call<{ cards: { id: string; links: { task?: string } }[] }>('/cards')).body.cards;
      const opened = cards.find((c) => c.links.task === 'S-001/T-002');
      expect(opened).toBeDefined();
      expect(after.start).toContain(opened!.id);
      expect(before.start).not.toContain(opened!.id);
    } finally { await w.close(); }
  }, 90_000);
});
