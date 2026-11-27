import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkedGitPaths, openGit, withoutGitMaintenance } from '../../server/src/features/sandbox/policy.ts';

const P = (...p: string[]) => path.resolve('/w', ...p);
const files = (map: Record<string, string>) => (file: string) => map[path.resolve(file)] ?? null;

describe('the git data of a linked worktree inside the sandbox', () => {
  it('opens what a commit writes and leaves config and hooks read-only', () => {
    const got = linkedGitPaths(P('copy'), files({ [P('copy', '.git')]: `gitdir: ${P('clone', '.git', 'worktrees', 'copy')}\n`, [P('clone', '.git', 'worktrees', 'copy', 'commondir')]: '../..\n' }));
    expect(got.read).toEqual([P('clone', '.git')]);
    expect(got.write.slice(0, 2)).toEqual([P('clone', '.git', 'worktrees', 'copy'), P('clone', '.git', 'objects')]);
    expect(got.write.at(-1)).toBe(P('clone', '.git', 'agent-harness'));
    expect(got.write.some((w) => /config|hooks/.test(w))).toBe(false);
  });

  it('adds nothing for an ordinary clone or a folder without git', () => {
    expect(linkedGitPaths(P('repo'), files({}))).toEqual({ read: [], write: [], deny: [] });
    expect(linkedGitPaths(P('repo'), files({ [P('repo', '.git')]: 'not a pointer' }))).toEqual({ read: [], write: [], deny: [] });
  });

  it('keeps another registered project denied except for the .git it shares with this one', () => {
    const list = () => ['src', '.git', 'README.md'];
    expect(openGit([P('clone'), P('other')], P('clone', '.git'), list)).toEqual([P('clone', 'src'), P('clone', 'README.md'), P('other')]);
    expect(openGit([P('other')], undefined, list)).toEqual([P('other')]);
  });

  it('turns off automatic git maintenance and keeps config entries the session already sets', () => {
    const env: Record<string, string> = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'a' };
    withoutGitMaintenance(env);
    expect(env).toMatchObject({ GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_KEY_1: 'maintenance.auto', GIT_CONFIG_VALUE_1: 'false', GIT_CONFIG_KEY_2: 'gc.auto', GIT_CONFIG_VALUE_2: '0' });
    const bare: Record<string, string> = {};
    withoutGitMaintenance(bare);
    expect(bare.GIT_CONFIG_COUNT).toBe('2');
  });
});
