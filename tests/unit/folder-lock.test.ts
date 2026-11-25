import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { releaseFolderLock, takeFolderLock } from '../../server/src/features/lifecycle/index.ts';
import { tempDir } from '../support/fixture.ts';

const GONE = 2 ** 22 + 7;

describe('one ERZA per data folder', () => {
  it('takes a free folder, refuses a second live process, and frees it on release', () => {
    const dir = tempDir('lock');
    expect(takeFolderLock(dir)).toBeNull();
    expect(() => takeFolderLock(dir, GONE)).toThrow(new RegExp(`process ${process.pid}\\) already uses the data folder`));
    releaseFolderLock(dir);
    expect(fs.existsSync(path.join(dir, '.lock'))).toBe(false);
    expect(takeFolderLock(dir)).toBeNull();
    releaseFolderLock(dir);
  });

  it('takes over a lock left by a process that is gone, and one it cannot read', () => {
    const dir = tempDir('lock');
    fs.writeFileSync(path.join(dir, '.lock'), JSON.stringify({ pid: GONE }));
    expect(takeFolderLock(dir)).toMatch(new RegExp(`left by process ${GONE}, which is no longer running`));
    releaseFolderLock(dir);
    fs.writeFileSync(path.join(dir, '.lock'), 'garbage');
    expect(takeFolderLock(dir)).toMatch(/no longer running/);
    releaseFolderLock(dir);
  });

  it('leaves alone a lock that belongs to another process', () => {
    const dir = tempDir('lock');
    takeFolderLock(dir);
    releaseFolderLock(dir, GONE);
    expect(fs.existsSync(path.join(dir, '.lock'))).toBe(true);
    releaseFolderLock(dir);
  });

  it.runIf(process.platform === 'win32')('takes over a lock whose process id now belongs to another program', () => {
    const dir = tempDir('lock-reused');
    fs.writeFileSync(path.join(dir, '.lock'), JSON.stringify({ pid: 4, startedAt: new Date().toISOString() }));
    expect(takeFolderLock(dir)).toMatch(/left by process 4, which is no longer running/);
    releaseFolderLock(dir);
  });
});
