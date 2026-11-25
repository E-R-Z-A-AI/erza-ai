import { describe, expect, it } from 'vitest';
import { outsideWriteScope } from '../../server/src/features/sessions/write-scope.ts';

const task = (...teamWrites: string[]) => ({ root: '/repo', teamWrites });

describe('outsideWriteScope', () => {
  it('lets a task without a scope, and any tier but write, through', () => {
    expect(outsideWriteScope({ root: '/repo' }, 'write', ['/repo/a.ts'])).toBe(false);
    expect(outsideWriteScope(task('src/**'), 'shell', undefined)).toBe(false);
  });

  it('flags a write outside the globs or folders, and one with no path', () => {
    expect(outsideWriteScope(task('src/**'), 'write', ['/repo/src/a/b.ts'])).toBe(false);
    expect(outsideWriteScope(task('src'), 'write', ['/repo/src/a.ts'])).toBe(false);
    expect(outsideWriteScope(task('src/*.ts'), 'write', ['/repo/src/run.sh'])).toBe(true);
    expect(outsideWriteScope(task('src/**'), 'write', ['/repo/docs/x.md'])).toBe(true);
    expect(outsideWriteScope(task('src/**'), 'write', ['/elsewhere/src/a.ts'])).toBe(true);
    expect(outsideWriteScope(task('src/**'), 'write', undefined)).toBe(true);
    expect(outsideWriteScope(task('src/**'), 'write', ['/repo/src/a.ts', '/repo/package.json'])).toBe(true);
  });

  it('does not let a relative path climb out of the scope', () => {
    expect(outsideWriteScope(task('src'), 'write', ['src/../package.json'])).toBe(true);
    expect(outsideWriteScope(task('src/**'), 'write', ['src/../../etc/x'])).toBe(true);
    expect(outsideWriteScope(task('src'), 'write', ['./src/a/../b.ts'])).toBe(false);
  });
});
