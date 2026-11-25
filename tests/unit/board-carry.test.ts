import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BoardCardRow } from '../../contracts/board.ts';
import { carryUncommitted } from '../../server/src/features/isolation/uncommitted.ts';
import { gitRunner } from '../../server/src/features/isolation/git.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { readyCards } from '../../web/src/features/work/columns.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';

const config = loadConfig({ ACC_DATA_DIR: tempDir('carry-data'), ACC_ISOLATION_CARRY_FILE_BYTES: '10' });
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

describe('carrying uncommitted work into a copy', () => {
  it('takes modified, staged, new and deleted files and leaves secrets, big files and ignored files behind', async () => {
    const repo = plainRepo('carry');
    put(path.join(repo, '.gitignore'), 'out/\n');
    git(repo, 'add', '.gitignore');
    git(repo, 'commit', '-qm', 'ignore');
    const copy = path.join(tempDir('carry-copy'), 'wt');
    git(repo, 'worktree', 'add', '-q', copy, 'HEAD', '--detach');
    put(path.join(repo, 'README.md'), '# edited\n');
    put(path.join(repo, 'staged.txt'), 's');
    git(repo, 'add', 'staged.txt');
    put(path.join(repo, 'a/b/new.txt'), 'n');
    put(path.join(repo, '.env'), 'K=1');
    put(path.join(repo, 'big.bin'), 'x'.repeat(50));
    put(path.join(repo, 'out/skip.txt'), 'i');
    fs.rmSync(path.join(repo, 'src/app/main.py'));

    const carried = await carryUncommitted(gitRunner(config), config, repo, copy);
    expect(carried.copied).toBe(4);
    expect(carried.left.sort()).toEqual(['.env', 'big.bin']);
    expect(fs.readFileSync(path.join(copy, 'README.md'), 'utf8')).toBe('# edited\n');
    expect(fs.existsSync(path.join(copy, 'a/b/new.txt'))).toBe(true);
    expect(fs.existsSync(path.join(copy, 'src/app/main.py'))).toBe(false);
    for (const f of ['.env', 'big.bin', 'out/skip.txt']) expect(fs.existsSync(path.join(copy, f))).toBe(false);
  });
});

describe('Start all ready count', () => {
  const row = (extra: Partial<BoardCardRow>) => ({ status: 'todo', blocked: false, kitState: null, ...extra }) as BoardCardRow;
  it('leaves out waiting cards and cards whose kit task is cancelled or done', () => {
    const cards = [row({ id: 'a' }), row({ id: 'b', blocked: true }), row({ id: 'c', kitState: 'cancelled' }), row({ id: 'd', kitState: 'done' }), row({ id: 'e', kitState: 'ready' })];
    expect(readyCards(cards).map((c) => c.id)).toEqual(['a', 'e']);
  });
});
