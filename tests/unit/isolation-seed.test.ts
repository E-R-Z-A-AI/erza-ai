import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitRunner } from '../../server/src/features/isolation/git.ts';
import { seedBuildOutputs } from '../../server/src/features/isolation/seed.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';

const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const configWith = (env: Record<string, string>) => loadConfig({ ACC_DATA_DIR: tempDir('seed-data'), ...env });

function setup() {
  const repo = plainRepo('seed');
  put(path.join(repo, '.gitignore'), 'obj/\nbin/\n');
  git(repo, 'add', '.gitignore');
  git(repo, 'commit', '-qm', 'ignore');
  const copy = path.join(tempDir('seed-copy'), 'wt');
  git(repo, 'worktree', 'add', '-q', copy, 'HEAD', '--detach');
  return { repo, copy };
}

describe('seeding a new copy with build outputs', () => {
  it('does nothing while no folder name is listed', async () => {
    const { repo, copy } = setup();
    put(path.join(repo, 'src/app/obj/a.dll'), 'x');
    const config = configWith({});
    expect(config.isolationSeedDirs).toEqual([]);
    expect((await seedBuildOutputs(gitRunner(config), config, repo, copy)).files).toBe(0);
    expect(fs.existsSync(path.join(copy, 'src/app/obj/a.dll'))).toBe(false);
  });

  it('copies listed ignored folders with their times, and leaves secrets, links, unignored folders and node_modules out', async () => {
    const { repo, copy } = setup();
    put(path.join(repo, 'src/app/obj/a.dll'), 'x');
    put(path.join(repo, 'src/app/obj/sub/b.json'), 'y');
    put(path.join(repo, 'src/app/obj/.env'), 'K=1');
    put(path.join(repo, 'src/app/obj/key.pem'), 'k');
    put(path.join(repo, 'src/other/obj/c.dll'), 'z');
    put(path.join(repo, 'node_modules/p/obj/d.dll'), 'n');
    put(path.join(repo, 'src/app/bin/e.dll'), 'e');
    fs.writeFileSync(path.join(repo, '.git/info/exclude'), 'src/other/obj/\n', { flag: 'a' });
    const old = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(path.join(repo, 'src/app/obj/a.dll'), old, old);
    try { fs.symlinkSync(path.join(repo, 'README.md'), path.join(repo, 'src/app/obj/link')); } catch { /* no symlink right */ }

    const config = configWith({ ACC_ISOLATION_SEED_DIRS: 'obj' });
    const seeded = await seedBuildOutputs(gitRunner(config), config, repo, copy);
    expect(seeded.dirs.sort()).toEqual(['src/app/obj', 'src/other/obj']);
    expect(fs.readFileSync(path.join(copy, 'src/app/obj/sub/b.json'), 'utf8')).toBe('y');
    expect(fs.statSync(path.join(copy, 'src/app/obj/a.dll')).mtimeMs).toBe(old.getTime());
    for (const f of ['src/app/obj/.env', 'src/app/obj/key.pem', 'src/app/obj/link', 'node_modules/p/obj/d.dll', 'src/app/bin/e.dll']) expect(fs.existsSync(path.join(copy, f))).toBe(false);
  });

  it('leaves a folder that is not ignored out', async () => {
    const { repo, copy } = setup();
    put(path.join(repo, 'src/lib/cache/tracked.txt'), 't');
    const config = configWith({ ACC_ISOLATION_SEED_DIRS: 'cache' });
    const seeded = await seedBuildOutputs(gitRunner(config), config, repo, copy);
    expect(seeded).toMatchObject({ files: 0, left: ['src/lib/cache'] });
    expect(fs.existsSync(path.join(copy, 'src/lib/cache'))).toBe(false);
  });

  it('leaves a folder out whole when it would pass the limits', async () => {
    const { repo, copy } = setup();
    put(path.join(repo, 'a/obj/1'), '1');
    put(path.join(repo, 'a/obj/2'), '2');
    put(path.join(repo, 'b/obj/3'), '3');
    const config = configWith({ ACC_ISOLATION_SEED_DIRS: 'obj', ACC_ISOLATION_SEED_MAX_FILES: '2' });
    const seeded = await seedBuildOutputs(gitRunner(config), config, repo, copy);
    expect(seeded.dirs).toEqual(['a/obj']);
    expect(seeded.left).toEqual(['b/obj']);
    expect(fs.existsSync(path.join(copy, 'b/obj/3'))).toBe(false);
  });
});
