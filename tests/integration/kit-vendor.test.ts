import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { updatePlan } from '../../server/src/features/harness/kit-changes.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { git, harnessRepo, KIT, kit, plainRepo, removeTree, tempDir } from '../support/fixture.ts';

const made: string[] = [];
afterAll(() => { for (const d of made) removeTree(d); });
const config = loadConfig({ ...isolatedEnv(tempDir('kit-vendor-data')), ACC_KIT_DIR: KIT });
const unchanged = (root: string) => updatePlan(config, root).files.filter((f) => !['same', 'keep'].includes(f.action));
const slashes = (p: string) => p.replace(/\\/g, '/');

const hook = (root: string, script: string, payload: object): string =>
  execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', path.join(root, '.claude/hooks', script)], { cwd: root, input: JSON.stringify(payload), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

describe('the vendored kit, installed for real', () => {
  it('K1: a fresh install and an immediate update plan agree, in the core and the full profile', () => {
    const core = harnessRepo('vendor-core');
    made.push(core);
    expect(fs.existsSync(path.join(core, '.agents/map/README.md'))).toBe(false);
    expect(fs.existsSync(path.join(core, '.agents/modules/_TEMPLATE.md'))).toBe(false);
    expect(unchanged(core)).toEqual([]);
    expect(updatePlan(config, core).files.some((f) => f.path.startsWith('.agents/map/'))).toBe(false);

    const full = plainRepo('vendor-full');
    made.push(full);
    execFileSync('pwsh', ['-NoProfile', '-File', path.join(KIT, 'install.ps1'), '-Target', full, '-Profile', 'full'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    for (const f of ['.agents/map/README.md', '.agents/map/_TEMPLATE.md', '.agents/modules/_TEMPLATE.md']) expect(fs.existsSync(path.join(full, f)), f).toBe(true);
    expect(unchanged(full)).toEqual([]);
  });

  it('K3: the plan says merge only when the wiring would change', () => {
    const root = harnessRepo('vendor-merge');
    made.push(root);
    const wiring = path.join(root, '.claude/settings.json');
    const actions = () => Object.fromEntries(updatePlan(config, root).files.filter((f) => f.path.endsWith('settings.json') || f.path.endsWith('hooks.json')).map((f) => [f.path, f.action]));
    expect(actions()).toEqual({ '.claude/settings.json': 'same', '.codex/hooks.json': 'same' });
    const settings = JSON.parse(fs.readFileSync(wiring, 'utf8').replace(/^﻿/, ''));
    delete settings.hooks.Stop;
    fs.writeFileSync(wiring, JSON.stringify(settings));
    expect(actions()['.claude/settings.json']).toBe('merge');
  });

  it('K2 and K5: help lists the verbs, and tasks new scaffolds a task and refuses an existing id', () => {
    const root = harnessRepo('vendor-tasks');
    made.push(root);
    expect(kit(root, 'help').stdout).toMatch(/tasks new <S-xxx>\/<T-xxx>/);
    expect(kit(root, 'tasks', 'new', 'S-001/T-001', 'Show the tax lines').status).toBe(0);
    const dir = path.join(root, '.agents/tasks/S-001/T-001-show-the-tax-lines');
    const contract = fs.readFileSync(path.join(dir, 'CONTRACT.md'), 'utf8');
    expect(contract).toMatch(/^id: T-001$/m);
    expect(contract).toMatch(/^scope: S-001$/m);
    expect(contract).toMatch(/^title: Show the tax lines$/m);
    for (const f of fs.readdirSync(dir)) expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).not.toMatch(/[ST]-000/);
    expect(fs.readFileSync(path.join(dir, 'PROMPT.md'), 'utf8')).toContain('task/T-001-show-the-tax-lines');
    expect(kit(root, 'tasks', 'new', 'S-001/T-001', 'again').status).not.toBe(0);
    expect(kit(root, 'tasks', 'new', 'one', 'x').status).not.toBe(0);
    expect(kit(root, 'tasks', 'new', 'S-001/T-002', 'Second').status).toBe(0);
  });

  it("K4 and K6: the edit guard says Blocked and denies, and the stop gate falls back to the task's accept commands", () => {
    const root = harnessRepo('vendor-gate');
    made.push(root);
    expect(kit(root, 'tasks', 'new', 'S-001/T-001', 'Docs page').status).toBe(0);
    const dir = path.join(root, '.agents/tasks/S-001/T-001-docs-page');
    const contractFile = path.join(dir, 'CONTRACT.md');
    fs.writeFileSync(contractFile, fs.readFileSync(contractFile, 'utf8').replace(/^state: .*$/m, 'state: active').replace(/^worktree:.*$/m, `worktree: ${slashes(root)}`).replace(/^owner: .*$/m, 'owner: me'));
    fs.writeFileSync(path.join(dir, 'contract.json'), JSON.stringify({ writes: ['docs/**'], accept: ['Write-Output accepted'], updates_docs: [] }));
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'task', '--no-verify');

    const guard = JSON.parse(hook(root, 'guard-edits.ps1', { tool_name: 'Write', tool_input: { file_path: `${slashes(root)}/src/app/main.py`, content: 'x' }, session_id: 's1' })).hookSpecificOutput;
    expect(guard.permissionDecision).toBe('deny');
    expect(guard.permissionDecisionReason).toMatch(/^Blocked by /);
    expect(guard.permissionDecisionReason).not.toMatch(/Warning/);

    hook(root, 'session-brief.ps1', { session_id: 's1', source: 'startup' });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs/new.md'), 'hello\n');
    const blocked = JSON.parse(hook(root, 'completion-gate.ps1', { session_id: 's1' }));
    expect(blocked.decision).toBe('block');
    expect(blocked.reason).toContain('tasks accept S-001/T-001');
    expect(blocked.reason).toContain('Write-Output accepted');
    expect(kit(root, 'tasks', 'accept', 'S-001/T-001').status).toBe(0);
    expect(hook(root, 'completion-gate.ps1', { session_id: 's1' }).trim()).toBe('');
  });

  const pass = 'pwsh -NoProfile -Command "exit 0"';
  const fail = 'pwsh -NoProfile -Command "exit 1"';
  const configure = (root: string, commands: object, verification: string[]) => {
    const file = path.join(root, '.agents/harness/scopes.json');
    const json = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    json.commands = commands;
    json.scopes = [{ id: 'app', title: 'App', kind: 'code', paths: ['src/'], verification }];
    fs.writeFileSync(file, JSON.stringify(json, null, 2));
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'scopes', '--no-verify');
  };
  const openTask = (root: string) => {
    expect(kit(root, 'tasks', 'new', 'S-001/T-001', 'Change app').status).toBe(0);
    const dir = path.join(root, '.agents/tasks/S-001/T-001-change-app');
    const file = path.join(dir, 'CONTRACT.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^state: .*$/m, 'state: active').replace(/^worktree:.*$/m, `worktree: ${slashes(root)}`).replace(/^owner: .*$/m, 'owner: me'));
    fs.writeFileSync(path.join(dir, 'contract.json'), JSON.stringify({ writes: ['src/**'], accept: ['git --version'], updates_docs: [] }));
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'task', '--no-verify');
  };
  const bash = (root: string, script: string, payload: object): string =>
    execFileSync('bash', [path.join(root, '.claude/hooks', script)], { cwd: root, input: JSON.stringify(payload), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

  it('G1: with a task open the gate asks for its accept commands, not a failing whole-project scope check, in PowerShell and bash', () => {
    for (const shell of ['pwsh', 'bash'] as const) {
      const root = harnessRepo(`vendor-g1-${shell}`);
      made.push(root);
      configure(root, { whole: { operation: 'test', command: fail, workingDirectory: '.' } }, ['whole']);
      openTask(root);
      const run = (script: string) => (shell === 'pwsh' ? hook(root, `${script}.ps1`, { session_id: 's1', source: 'startup' }) : bash(root, `${script}.sh`, { session_id: 's1', source: 'startup' }));
      run('session-brief');
      fs.writeFileSync(path.join(root, 'src/app/main.py'), 'print(3)\n');
      const blocked = JSON.parse(run('completion-gate'));
      expect(blocked.decision, shell).toBe('block');
      expect(blocked.reason, shell).toContain('tasks accept S-001/T-001');
      expect(blocked.reason, shell).not.toContain('verify -Execute');
      expect(kit(root, 'tasks', 'accept', 'S-001/T-001').status).toBe(0);
      expect(run('completion-gate').trim(), shell).toBe('');
    }
  });

  it('G2: verify runs the fast commands, -Full adds the ones marked full, and the gate asks only for the fast ones', () => {
    const root = harnessRepo('vendor-g2');
    made.push(root);
    configure(root, { fast: { operation: 'build', command: pass, workingDirectory: '.' }, whole: { operation: 'test', command: fail, workingDirectory: '.', full: true } }, ['fast', 'whole']);
    fs.writeFileSync(path.join(root, 'src/app/main.py'), 'print(4)\n');
    const quick = kit(root, 'verify', '-Execute');
    expect(quick.status).toBe(0);
    expect(quick.stdout).toMatch(/full profile only/);
    expect(kit(root, 'verify', '-Execute', '-Full').status).toBe(1);

    const fresh = harnessRepo('vendor-g2-gate');
    made.push(fresh);
    configure(fresh, { fast: { operation: 'build', command: pass, workingDirectory: '.' }, whole: { operation: 'test', command: fail, workingDirectory: '.', full: true } }, ['fast', 'whole']);
    hook(fresh, 'session-brief.ps1', { session_id: 's2', source: 'startup' });
    fs.writeFileSync(path.join(fresh, 'src/app/main.py'), 'print(5)\n');
    const reason = JSON.parse(hook(fresh, 'completion-gate.ps1', { session_id: 's2' })).reason as string;
    expect(reason).toContain(`fast (${pass})`);
    expect(reason).not.toContain('whole');
    expect(kit(fresh, 'verify', '-Execute').status).toBe(0);
    expect(hook(fresh, 'completion-gate.ps1', { session_id: 's2' }).trim()).toBe('');
  });

  const hooksDir = (root: string) => path.resolve(root, git(root, 'rev-parse', '--git-path', 'hooks').trim());
  const addSpec = (root: string) => {
    fs.writeFileSync(path.join(root, '.agents/specs/new-spec.md'), '# New spec\n\nWhat it does.\n');
    git(root, 'add', '-A');
  };
  const commitSpec = (root: string) => git(root, 'commit', '-qm', 'add a spec\n\nWhy: test.\nCheck: not run, docs only.');

  it('G3: a stale generated index is rebuilt by the pre-commit hook and lands in the same commit', () => {
    const root = harnessRepo('vendor-g3');
    made.push(root);
    expect(fs.readFileSync(path.join(hooksDir(root), 'pre-commit'), 'utf8')).toContain('refresh-index');
    addSpec(root);
    expect(kit(root, 'check-index').status).not.toBe(0);
    commitSpec(root);
    expect(kit(root, 'check-index').status).toBe(0);
    expect(git(root, 'status', '--porcelain').trim()).toBe('');
    expect(git(root, 'show', '--name-only', '--format=', 'HEAD')).toContain('.agents/index.generated.json');
  });

  it('G4: without the pre-commit hook a stale index only warns at commit-msg and the commit goes through', () => {
    const root = harnessRepo('vendor-g4');
    made.push(root);
    fs.rmSync(path.join(hooksDir(root), 'pre-commit'));
    addSpec(root);
    commitSpec(root);
    expect(kit(root, 'check-index').status).not.toBe(0);
    expect(git(root, 'status', '--porcelain').trim()).toBe('');
  });

  it('S1: updating a shared-skills project refreshes the harness-kit skill in .agents/skills and its mirrors, and only that skill, in PowerShell and bash', () => {
    for (const shell of ['pwsh', 'bash'] as const) {
      const root = harnessRepo(`vendor-s1-${shell}`);
      made.push(root);
      const skillsOf = (dir: string) => path.join(root, dir);
      const old = fs.readFileSync(path.join(root, '.claude/skills/harness-kit/SKILL.md'), 'utf8') + '\nOLD KIT\n';
      for (const dir of ['.agents/skills', '.claude/skills', '.gemini/skills']) {
        fs.mkdirSync(skillsOf(`${dir}/harness-kit`), { recursive: true });
        fs.writeFileSync(path.join(skillsOf(`${dir}/harness-kit`), 'SKILL.md'), old);
        fs.mkdirSync(skillsOf(`${dir}/mine`), { recursive: true });
        fs.writeFileSync(path.join(skillsOf(`${dir}/mine`), 'SKILL.md'), `---\nname: mine\n---\nmy own skill\n`);
      }
      fs.rmSync(skillsOf('.gemini/skills/harness-kit'), { recursive: true });
      expect(kit(root, 'skills', 'check').status, shell).not.toBe(0);

      const args = shell === 'pwsh' ? ['-NoProfile', '-File', path.join(KIT, 'install.ps1')] : [path.join(KIT, 'installer/install.bash')];
      execFileSync(shell, [...args, '-Target', root, '-Update'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

      const shipped = fs.readFileSync(path.join(KIT, 'kit/.claude/skills/harness-kit/SKILL.md'), 'utf8');
      for (const dir of ['.agents/skills', '.claude/skills', '.gemini/skills']) {
        expect(fs.readFileSync(skillsOf(`${dir}/harness-kit/SKILL.md`), 'utf8'), `${shell} ${dir}`).toBe(shipped);
        expect(fs.readFileSync(skillsOf(`${dir}/mine/SKILL.md`), 'utf8'), `${shell} ${dir} user skill`).toContain('my own skill');
      }
      expect(kit(root, 'skills', 'check').status, shell).toBe(0);
      expect(kit(root, 'doctor').stdout, shell).not.toMatch(/harness-kit (is missing|differs)/);
    }
  });
  it('K6: doctor names a missing path AGENTS.md references, and specs sync-index adds rows and a Status column without touching existing ones', () => {
    const root = harnessRepo('vendor-k6');
    made.push(root);
    fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nRules live in `.agents/rules/`.\n');
    fs.mkdirSync(path.join(root, '.agents/specs'), { recursive: true });
    fs.writeFileSync(path.join(root, '.agents/specs/01-intake.md'), '# 01 — Order intake\n');
    fs.writeFileSync(path.join(root, '.agents/specs/02-billing.md'), '# Billing flow\n');
    const readme = path.join(root, '.agents/specs/README.md');
    fs.writeFileSync(readme, '# Specs\n\n| # | File | Covers |\n|---|---|---|\n| 01 | [01-intake.md](01-intake.md) | my words |\n');
    git(root, 'add', '-A');
    const before = kit(root, 'doctor').stdout;
    expect(before).toMatch(/AGENTS\.md line \d+ names `\.agents\/rules\/`, which does not exist/);
    expect(before).toMatch(/specs\/README\.md has no row for spec 02 - workflow\.ps1 specs sync-index/);

    expect(kit(root, 'specs', 'sync-index').status).toBe(0);
    const text = fs.readFileSync(readme, 'utf8');
    expect(text).toContain('| # | File | Covers | Status |\n|---|---|---|---|');
    expect(text).toContain('| 01 | [01-intake.md](01-intake.md) | my words | status: unknown — fill in |');
    expect(text).toContain('| 02 | [02-billing.md](02-billing.md) | Billing flow | status: unknown — fill in |');
    expect(kit(root, 'specs', 'sync-index').stdout).toMatch(/every index row is there/);
    git(root, 'add', '-A');
    kit(root, 'build-index');
    expect(kit(root, 'doctor').stdout).not.toMatch(/has no row for spec/);
    for (const f of ['.agents/specs/sources/README.md', '.agents/specs/sources/_PRD-TEMPLATE.md']) expect(fs.existsSync(path.join(root, f)), f).toBe(true);
  });

  it('K7: in a linked worktree the install, doctor and brief say the hooks are shared, and -LocalHooks gives the worktree its own', () => {
    const root = harnessRepo('vendor-k7');
    made.push(root);
    const wt = path.join(tempDir('vendor-k7-wt'), 'tree');
    git(root, 'worktree', 'add', '-q', wt, '-b', 'k7');
    expect(kit(root, 'commit-hook', 'install').stdout).not.toMatch(/linked worktree/);
    const shared = kit(wt, 'commit-hook', 'install').stdout;
    expect(shared).toMatch(/linked worktree.*shared hooks folder/);
    expect(kit(wt, 'doctor').stdout).toMatch(/linked worktree/);
    expect(hook(wt, 'session-brief.ps1', { session_id: 'k7' })).toMatch(/NOTE: this is a linked worktree/);

    expect(kit(root, 'commit-hook', 'install', '-LocalHooks').status).not.toBe(0);
    expect(kit(wt, 'commit-hook', 'install', '-LocalHooks').stdout).toMatch(/local to this worktree/);
    expect(slashes(git(wt, 'rev-parse', '--git-path', 'hooks').trim())).toContain('/worktrees/');
    expect(fs.existsSync(path.join(slashes(git(wt, 'rev-parse', '--absolute-git-dir').trim()), 'hooks/commit-msg'))).toBe(true);
    expect(git(root, 'config', '--local', '--list')).not.toContain('core.hookspath');
    expect(kit(wt, 'doctor').stdout).not.toMatch(/linked worktree/);
  });

  const isolated = <T>(run: () => T): T => {
    process.env.HARNESS_ISOLATED = '1';
    try { return run(); } finally { delete process.env.HARNESS_ISOLATED; }
  };

  it('H1: a scope command marked hostOnly is skipped with the reason in isolation, and the gate does not owe it', () => {
    const root = harnessRepo('vendor-h1');
    made.push(root);
    configure(root, { fast: { operation: 'build', command: pass, workingDirectory: '.' }, docker: { operation: 'test', command: fail, workingDirectory: '.', hostOnly: true } }, ['fast', 'docker']);
    fs.writeFileSync(path.join(root, 'src/app/main.py'), 'print(5)\n');
    const inside = isolated(() => kit(root, 'verify', '-Execute'));
    expect(inside.status).toBe(0);
    expect(inside.stdout).toMatch(/host-only: this check runs on the host gate/);
    expect(kit(root, 'verify', '-Execute').status).toBe(1);
  });

  it('H2: accept_host commands are not run in isolation, are recorded NOT RUN, and fail the host run of tasks accept', () => {
    const root = harnessRepo('vendor-h2');
    made.push(root);
    openTask(root);
    const dir = path.join(root, '.agents/tasks/S-001/T-001-change-app');
    fs.writeFileSync(path.join(dir, 'contract.json'), JSON.stringify({ writes: ['src/**'], accept: [pass], accept_host: [fail], updates_docs: [] }));
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'host accept', '--no-verify');
    expect(isolated(() => kit(root, 'tasks', 'accept', 'S-001/T-001')).status).toBe(0);
    expect(fs.readFileSync(path.join(dir, 'REPORT.md'), 'utf8')).toMatch(/NOT RUN \(host-only\)/);
    expect(kit(root, 'tasks', 'accept', 'S-001/T-001').status).toBe(1);
  });
});
