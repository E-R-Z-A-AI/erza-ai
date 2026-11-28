import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runInstallCommand, runWorkflowArgs } from '../../server/src/features/harness/index.ts';
import { keepEvidence } from '../../server/src/features/isolation/index.ts';
import { findKitTask } from '../../server/src/features/tasks/kit.ts';
import { hostCheck } from '../../server/src/features/workflows/engine/host-check.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { contract, git, harnessRepo, kit, tempDir } from '../support/fixture.ts';

const FOLDER = '.agents/tasks/S-001-x/T-001-base';
const REF = 'S-001/T-001';
const BRANCH = 'card/run-r1';

function world(accept: string, scopes?: object) {
  const root = harnessRepo('evidence');
  const dir = contract(root, 'S-001-x/T-001-base', { id: 'T-001', scope: 'S-001', title: 'Base', state: 'ready', owner: 'dana', writes: '[src/app/**]' }, accept);
  fs.writeFileSync(path.join(dir, 'contract.json'), JSON.stringify({ writes: ['src/app/**'], accept: [accept] }, null, 2));
  if (scopes) {
    fs.mkdirSync(path.join(root, 'app'), { recursive: true });
    fs.writeFileSync(path.join(root, 'app/install.cjs'), "if (process.env.NODE_ENV === 'production' || process.argv[2] === 'fail') process.exit(3); require('fs').writeFileSync('installed.txt', 'ok');");
    const file = path.join(root, '.agents/harness/scopes.json');
    const base = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    fs.writeFileSync(file, JSON.stringify({ ...base, commands: { ...base.commands, ...scopes } }));
  }
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'task');
  const base = git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  git(root, 'branch', BRANCH);
  const config = loadConfig({ ACC_DATA_DIR: tempDir('evidence-data') });
  const limits = { fileChars: config.fileLimitChars, tasksMax: config.boardKitTasksMax, criteriaMax: config.boardCriteriaMax, criterionChars: config.boardCriterionChars, reasonChars: config.boardKitReasonChars };
  const audits: string[] = [];
  const check = hostCheck({
    port: {
      enabled: () => true,
      copy: async (_p, branch) => {
        const folder = tempDir('evidence-copy');
        fs.rmSync(folder, { recursive: true });
        git(root, 'worktree', 'add', '-q', '--detach', folder, branch);
        return { cwd: folder, release: async () => { git(root, 'worktree', 'remove', '--force', folder); } };
      },
      changed: async () => [],
      kit: (cwd, args, ms) => runWorkflowArgs(config, cwd, args, ms),
      install: (cwd, command, dir, ms) => runInstallCommand(config, path.join(cwd, dir), command, ms),
      read: (cwd, file) => (fs.existsSync(path.join(cwd, file)) ? fs.readFileSync(path.join(cwd, file), 'utf8') : null),
      keep: async (_p, copy, branch, files, message) => keepEvidence(config)(root, copy, branch, files, message),
      timeoutMs: config.workflowHostCheckTimeoutMs, installTimeoutMs: 60_000, evidenceChars: 2000,
    },
    runBranch: () => BRANCH,
    board: { get: async () => ({ links: { task: REF } }) as never },
    kit: { find: (_id, ref) => findKitTask(root, ref, limits), list: () => [] },
    audit: (r) => { audits.push(`${r.action}:${r.outcome}`); },
  });
  return { root, base, check: () => check({ runId: 'r1', projectId: 'p', cardId: 'c' }), audits };
}

describe('a passing host check keeps its evidence on the run branch', () => {
  it('commits only the task REPORT.md, so merging the run branch brings the proof along', async () => {
    const w = world('git --version');
    const tip = git(w.root, 'rev-parse', BRANCH).trim();
    expect((await w.check()).outcome).toBe('passed');
    expect(git(w.root, 'rev-list', '--count', `${tip}..${BRANCH}`).trim()).toBe('1');
    expect(git(w.root, 'diff', '--name-only', tip, BRANCH).trim()).toBe(`${FOLDER}/REPORT.md`);
    expect(git(w.root, 'log', '-1', '--format=%s', BRANCH).trim()).toBe(`Record host check evidence for ${REF}`);
    expect(w.audits).toContain('host check evidence kept:committed');
    expect(git(w.root, 'rev-parse', w.base).trim()).toBe(tip);
    git(w.root, 'merge', '-q', '--ff-only', BRANCH);
    const contractFile = path.join(w.root, FOLDER, 'CONTRACT.md');
    fs.writeFileSync(contractFile, fs.readFileSync(contractFile, 'utf8').replace(/state: \w+/, 'state: done'));
    expect(kit(w.root, 'tasks', 'check').status).toBe(0);
  });

  it('a failing check, or a run branch that moved, commits nothing', async () => {
    const w = world('git no-such-subcommand');
    const tip = git(w.root, 'rev-parse', BRANCH).trim();
    expect((await w.check()).outcome).toBe('failed');
    expect(git(w.root, 'rev-parse', BRANCH).trim()).toBe(tip);
    expect(w.audits.filter((a) => a.startsWith('host check evidence'))).toEqual([]);
  });
});

describe('the declared install runs first, without NODE_ENV', () => {
  const scopes = (command: string) => ({ 'app-install': { operation: 'install', command, workingDirectory: 'app' } });

  it('passes although the machine sets NODE_ENV=production, because the install never sees it', async () => {
    const w = world('git --version # app/', scopes('node install.cjs'));
    process.env.NODE_ENV = 'production';
    try { expect((await w.check()).outcome).toBe('passed'); } finally { delete process.env.NODE_ENV; }
  });

  it('a failing install fails the check, names the command and runs no acceptance', async () => {
    const w = world('git --version # app/', scopes('node install.cjs fail'));
    const out = await w.check();
    expect(out.outcome).toBe('failed');
    expect((out as { evidence: string }).evidence).toContain('node install.cjs fail');
    expect(w.audits).toContain('host check install failed:exited');
  });
});
