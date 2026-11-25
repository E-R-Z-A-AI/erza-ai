import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { releaseLock, runnerHolds, takeLock } from '../../server/src/features/workflows/standalone/bundle/lock.ts';
import { runnerSources } from '../../server/src/features/workflows/standalone/files.ts';
import { tempDir } from '../support/fixture.ts';

const GONE = 2 ** 22 + 7;
const LOCK_MODULE = path.resolve('server/src/features/workflows/standalone/bundle/lock.ts');

describe('the runner state folder lock', () => {
  it('refuses a second live runner and frees the folder on release', () => {
    const dir = tempDir('runner-lock');
    takeLock(dir);
    expect(() => takeLock(dir, GONE)).toThrow(new RegExp(`process ${process.pid}\\) already uses this state folder`));
    releaseLock(dir, GONE);
    expect(fs.existsSync(path.join(dir, 'lock'))).toBe(true);
    releaseLock(dir);
    expect(fs.existsSync(path.join(dir, 'lock'))).toBe(false);
  });

  it('takes over its own pid after a container restart and a dead pid in the old bare format', () => {
    const dir = tempDir('runner-lock');
    fs.writeFileSync(path.join(dir, 'lock'), String(process.pid));
    expect(runnerHolds(dir)).toBe(false);
    expect(() => takeLock(dir)).not.toThrow();
    fs.writeFileSync(path.join(dir, 'lock'), String(GONE));
    expect(() => takeLock(dir)).not.toThrow();
    releaseLock(dir);
  });

  it.runIf(process.platform === 'win32')('takes over a lock whose pid now belongs to another program', () => {
    const dir = tempDir('runner-lock');
    fs.writeFileSync(path.join(dir, 'lock'), '4');
    expect(() => takeLock(dir)).not.toThrow();
    releaseLock(dir);
  });

  it('releases the lock when the runner is stopped with SIGTERM', () => {
    const dir = tempDir('runner-lock');
    const script = `const { holdLock } = await import(${JSON.stringify(pathToFileURL(LOCK_MODULE).href)}); holdLock(${JSON.stringify(dir)}); process.emit('SIGTERM');`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(fs.existsSync(path.join(dir, 'lock'))).toBe(false);
  });

  it('travels in the exported runner bundle', () => {
    expect(runnerSources()).toContain('_shared/process-lock.ts');
  });
});
