import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { nextVersion, releaseKit } from '../../scripts/kit-release.ts';
import { kitUpdates } from '../../server/src/features/harness/kit-changes.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { git, removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

function repo(): { root: string; kit: string; commit: (file: string, text: string, subject: string) => void } {
  const root = tempDir('release');
  dirs.push(root);
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'user.name', 'fixture');
  git(root, 'config', 'core.autocrlf', 'false');
  const kit = path.join(root, 'vendor/kit');
  const commit = (file: string, text: string, subject: string) => {
    fs.mkdirSync(path.dirname(path.join(kit, file)), { recursive: true });
    fs.writeFileSync(path.join(kit, file), text);
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', subject);
  };
  commit('install.ps1', 'param()\n', 'first');
  fs.writeFileSync(path.join(kit, 'VERSION'), 'v2.0.1-10-ga81047b\n');
  fs.writeFileSync(path.join(kit, 'COMMITS'), 'a81047b\t2026-11-15\tOld change\n');
  fs.writeFileSync(path.join(kit, 'RELEASED_AT'), `${git(root, 'rev-parse', 'HEAD').trim()}\n`);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'seed release files');
  return { root, kit, commit };
}

const subjects = (commits: string[]) => commits.map((c) => c.split('\t')[2]);

describe('nextVersion', () => {
  it('starts the new line from a describe string and takes an explicit version', () => {
    expect(nextVersion('v2.0.1-10-ga81047b', 'minor')).toBe('v2.1.0');
    expect(nextVersion('v2.1.0', 'patch')).toBe('v2.1.1');
    expect(nextVersion('v2.1.4', 'major')).toBe('v3.0.0');
    expect(nextVersion('8589a12', '2.1.0')).toBe('v2.1.0');
    expect(() => nextVersion('8589a12', 'minor')).toThrow(/x\.y\.z/);
    expect(() => nextVersion('v2.1.0', 'sideways')).toThrow(/major, minor, patch/);
  });
});

describe('kit-release', () => {
  it('writes VERSION, prepends the kit commits since the last release, and records where it released', () => {
    const { root, kit, commit } = repo();
    expect(() => releaseKit(kit, 'minor')).toThrow(/Nothing to release/);
    commit('kit/a.md', 'a', 'Fix one');
    commit('kit/b.md', 'b', 'Fix two');
    fs.writeFileSync(path.join(kit, 'kit/untracked.md'), 'u');
    expect(() => releaseKit(kit, 'minor')).toThrow(/uncommitted/);
    fs.rmSync(path.join(kit, 'kit/untracked.md'));

    expect(releaseKit(kit, 'minor', { dryRun: true, today: '2026-11-18' }).version).toBe('v2.1.0');
    expect(fs.readFileSync(path.join(kit, 'VERSION'), 'utf8')).toBe('v2.0.1-10-ga81047b\n');

    const r = releaseKit(kit, 'minor', { today: '2026-11-18' });
    expect(subjects(r.commits)).toEqual(['Fix two', 'Fix one']);
    expect(fs.readFileSync(path.join(kit, 'VERSION'), 'utf8')).toBe('v2.1.0\n');
    const lines = fs.readFileSync(path.join(kit, 'COMMITS'), 'utf8').split('\n');
    expect(lines[0]).toBe('v2.1.0\t2026-11-18\tRelease v2.1.0');
    expect(lines[1]).toMatch(/^[0-9a-f]+\t\d{4}-\d{2}-\d{2}\tFix two$/);
    expect(lines[3]).toBe('a81047b\t2026-11-15\tOld change');
    expect(fs.readFileSync(path.join(kit, 'RELEASED_AT'), 'utf8').trim()).toBe(git(root, 'rev-parse', 'HEAD').trim());

    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'Release v2.1.0');
    expect(() => releaseKit(kit, 'patch')).toThrow(/Nothing to release/);
    commit('kit/c.md', 'c', 'Fix three');
    const next = releaseKit(kit, 'patch', { today: '2026-11-19' });
    expect(next.version).toBe('v2.1.1');
    expect(subjects(next.commits)).toEqual(['Fix three']);
  });
});

describe('a project stamped by an earlier or the current release', () => {
  function project(stamp: string): string {
    const root = tempDir('stamped');
    dirs.push(root);
    fs.mkdirSync(path.join(root, '.claude/scripts/workflow'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude/scripts/workflow/workflow.ps1'), '');
    fs.writeFileSync(path.join(root, '.claude/harness-kit.version'), `${stamp}\n`);
    return root;
  }

  it('is behind for an old describe stamp and current at the release it was installed from', async () => {
    const kitDir = tempDir('stamp-kit');
    dirs.push(kitDir);
    fs.mkdirSync(path.join(kitDir, 'kit'));
    fs.writeFileSync(path.join(kitDir, 'install.ps1'), '');
    fs.writeFileSync(path.join(kitDir, 'VERSION'), 'v2.1.1\n');
    fs.writeFileSync(path.join(kitDir, 'COMMITS'), ['v2.1.1\t2026-11-19\tRelease v2.1.1', 'ccc3333\t2026-11-19\tFix three', 'v2.1.0\t2026-11-18\tRelease v2.1.0', 'bbb2222\t2026-11-18\tFix two', 'aaa1111\t2026-11-18\tFix one', '8589a12\t2026-11-11\tStamp a bundled copy', 'a81047b\t2026-11-15\tOld change', ''].join('\n'));
    const config = loadConfig({ ...isolatedEnv(tempDir('stamp-data')), ACC_KIT_DIR: kitDir });
    const state = async (stamp: string) => (await kitUpdates(config, [{ id: 'p', name: 'p', path: project(stamp) }]))[0];

    expect(await state('8589a12 2026-11-11 profile=core')).toMatchObject({ behind: 3, since: [{ hash: 'ccc3333' }, { hash: 'bbb2222' }, { hash: 'aaa1111' }] });
    expect((await state('v2.0.1-10-ga81047b 2026-11-15 profile=core')).behind).toBe(4);
    expect((await state('v2.1.0 2026-11-18 profile=core')).behind).toBe(1);
    expect((await state('v2.1.1 2026-11-19 profile=core')).behind).toBe(0);
    expect((await state('v9.9.9 2026-11-19 profile=core')).behind).toBeNull();
  });
});
