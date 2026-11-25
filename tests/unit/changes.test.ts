import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readBranchChanges, validRef } from '../../server/src/features/changes/branch-diff.ts';
import { ghProblem, parsePulls } from '../../server/src/features/changes/pull.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { git, plainRepo } from '../support/fixture.ts';

describe('parsePulls', () => {
  const row = (over: object) => JSON.stringify([{ number: 7, title: 'Fix', state: 'OPEN', url: 'https://github.com/o/r/pull/7', isDraft: false, statusCheckRollup: [], ...over }]);

  it('maps state, draft and merged', () => {
    expect(parsePulls(row({}))?.state).toBe('open');
    expect(parsePulls(row({ isDraft: true }))?.state).toBe('draft');
    expect(parsePulls(row({ state: 'MERGED' }))?.state).toBe('merged');
    expect(parsePulls(row({ state: 'CLOSED' }))?.state).toBe('closed');
  });

  it('counts check runs and status contexts', () => {
    const rollup = [
      { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' },
      { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' },
      { __typename: 'StatusContext', state: 'SUCCESS' },
      { __typename: 'StatusContext', state: 'PENDING' },
    ];
    expect(parsePulls(row({ statusCheckRollup: rollup }))?.checks).toEqual({ passed: 2, failed: 1, pending: 2 });
  });

  it('is null for no pull request or bad output', () => {
    expect(parsePulls('[]')).toBeNull();
    expect(parsePulls('not json')).toBeNull();
    expect(parsePulls('[{"number":"x"}]')).toBeNull();
  });

  it('words a missing or signed-out gh plainly', () => {
    expect(ghProblem({ outcome: 'not-found', stderr: '' })).toMatch(/not installed/);
    expect(ghProblem({ outcome: 'exited', stderr: 'To get started with GitHub CLI, please run: gh auth login' })).toMatch(/Sign in/);
  });
});

describe('readBranchChanges', () => {
  const config = loadConfig({});
  const write = (root: string, rel: string, body: string | Buffer) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };

  it('lists changed files against the main branch, hides secrets, marks binaries', async () => {
    const repo = plainRepo('changes');
    const main = git(repo, 'branch', '--show-current').trim();
    git(repo, 'checkout', '-q', '-b', 'feature/x');
    write(repo, 'src/new.ts', 'a\nb\n');
    write(repo, 'src/app/main.py', 'print(1)\nprint(9)\n');
    write(repo, '.env', 'KEY=secret\n');
    write(repo, 'logo.bin', Buffer.from([0, 1, 2, 0, 3]));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'work');

    const r = await readBranchChanges(config, repo, {});
    expect(r.branch).toBe('feature/x');
    expect(r.base).toBe(main);
    expect(r.hidden).toBe(true);
    expect(JSON.stringify(r)).not.toContain('KEY=secret');
    expect(JSON.stringify(r)).not.toContain('ghp_abcdefghij');
    const byPath = Object.fromEntries(r.files.map((f) => [f.path, f]));
    expect(byPath['src/new.ts']).toMatchObject({ added: 2, removed: 0, binary: false });
    expect(byPath['src/new.ts'].diff).toContain('+a');
    expect(byPath['src/app/main.py']).toMatchObject({ added: 1, removed: 0 });
    expect(byPath['logo.bin']).toMatchObject({ binary: true, added: null, diff: null });
  });

  it('cuts a diff past the per-file limit and says so on the main branch', async () => {
    const repo = plainRepo('changes-cut');
    const main = git(repo, 'branch', '--show-current').trim();
    expect((await readBranchChanges(config, repo, {})).note).toMatch(/main branch/);
    git(repo, 'checkout', '-q', '-b', 'big');
    write(repo, 'big.txt', 'x\n'.repeat(500));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'big');
    const r = await readBranchChanges(loadConfig({ ACC_EVIDENCE_CHANGES_FILE_CHARS: '100' }), repo, { base: main });
    expect(r.files[0]).toMatchObject({ truncated: true, added: 500 });
    expect(r.files[0].diff!.length).toBeLessThanOrEqual(100);
  });

  it('refuses names that could be read as options', () => {
    expect(validRef(config, '--output=x')).toBe(false);
    expect(validRef(config, 'a..b')).toBe(false);
    expect(validRef(config, 'feature/ok-1')).toBe(true);
  });
});
