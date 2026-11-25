import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSensitiveOnDisk } from '../../server/src/features/artifacts/index.ts';
import { listProjectFiles, type FileListOptions } from '../../server/src/features/projects/index.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';

const options = (o: Partial<FileListOptions> = {}): FileListOptions => ({ filesMax: 50, hashBytes: 1_000, ignore: ['node_modules', '.git'], sensitive: isSensitiveOnDisk, git: { command: 'git', timeoutMs: 10_000, outputLimitChars: 1_000_000 }, ...o });
const put = (root: string, rel: string, text = 'x') => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const paths = async (root: string, q: Parameters<typeof listProjectFiles>[1], o?: Partial<FileListOptions>) => (await listProjectFiles(root, q, options(o))).map((f) => f.path);

function specsProject(git: boolean): string {
  const root = git ? plainRepo('specs') : tempDir('specs');
  put(root, '.agents/specs/01-one.md', '# One');
  put(root, '.agents/specs/02-two.md', '# Two, which is longer than the hash limit set below');
  put(root, '.agents/specs/notes.txt');
  put(root, '.agents/specs/deep/03-three.md');
  put(root, '.agents/specs/.env', 'KEY=secret');
  put(root, '.agents/specs/server.pem');
  put(root, '.agents/specs/node_modules/x.md');
  put(root, '.agents/specs/build.log');
  if (git) put(root, '.gitignore', '*.log\n');
  return root;
}

describe('listing a project folder for a workflow step', () => {
  it('AC-1: lists by pattern with size, time and hash, and leaves out ignored, git-ignored and sensitive files; never contents', async () => {
    const root = specsProject(true);
    const files = await listProjectFiles(root, { folder: '.agents/specs', pattern: '**/*.md' }, options({ hashBytes: 10 }));
    expect(files.map((f) => f.path)).toEqual(['.agents/specs/01-one.md', '.agents/specs/02-two.md', '.agents/specs/deep/03-three.md']);
    expect(files[0]).toEqual({ path: '.agents/specs/01-one.md', size: 5, changedAt: expect.any(String), hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(files[1].hash).toBeNull();
    expect(JSON.stringify(files)).not.toContain('# One');
    expect(await paths(root, { folder: '.agents/specs' })).not.toEqual(expect.arrayContaining(['.agents/specs/build.log']));
    expect(await paths(root, { folder: '.agents/specs', pattern: '*.md' })).toEqual(['.agents/specs/01-one.md', '.agents/specs/02-two.md']);
  });

  it('AC-1: a folder outside git is walked with the same exclusions, and changedSince keeps only newer files', async () => {
    const root = specsProject(false);
    expect(await paths(root, { folder: '.agents/specs' })).toEqual(['.agents/specs/01-one.md', '.agents/specs/02-two.md', '.agents/specs/build.log', '.agents/specs/deep/03-three.md', '.agents/specs/notes.txt']);
    const old = new Date(Date.now() - 60_000);
    for (const f of ['01-one.md', '02-two.md', 'build.log', 'deep/03-three.md']) fs.utimesSync(path.join(root, '.agents/specs', f), old, old);
    expect(await paths(root, { folder: '.agents/specs', changedSince: new Date(Date.now() - 30_000).toISOString() })).toEqual(['.agents/specs/notes.txt']);
    await expect(listProjectFiles(root, { folder: '.agents/specs', changedSince: 'yesterday-ish' }, options())).rejects.toThrow(/not a date/);
  });

  it('AC-1: more files than the limit fails with the count', async () => {
    const root = specsProject(true);
    await expect(listProjectFiles(root, { folder: '.agents/specs' }, options({ filesMax: 2 }))).rejects.toThrow('The folder has 4 files, more than 2');
  });

  it('AC-S5: .., an absolute path, a link out of the project and a sensitive name return nothing of them', async () => {
    const root = specsProject(false);
    const outside = tempDir('outside');
    put(outside, 'secret-plan.md', 'outside the project');
    fs.symlinkSync(outside, path.join(root, '.agents/specs/linked'), 'junction');
    await expect(listProjectFiles(root, { folder: '../' }, options())).rejects.toThrow(/inside the project/);
    await expect(listProjectFiles(root, { folder: outside }, options())).rejects.toThrow(/inside the project/);
    await expect(listProjectFiles(root, { folder: '.agents/specs/linked' }, options())).rejects.toThrow(/inside the project/);
    const listed = await paths(root, { folder: '.agents/specs' });
    expect(listed.filter((p) => p.includes('linked') || p.includes('.env') || p.endsWith('.pem'))).toEqual([]);
    const gitRoot = specsProject(true);
    fs.symlinkSync(outside, path.join(gitRoot, '.agents/specs/linked'), 'junction');
    expect((await paths(gitRoot, { folder: '.agents/specs' })).filter((p) => p.includes('linked') || p.includes('.env') || p.endsWith('.pem'))).toEqual([]);
  });
});
