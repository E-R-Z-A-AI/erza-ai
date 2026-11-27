import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { takeLockFile } from '../../server/src/shared/process-lock.ts';
import { tempDir } from '../support/fixture.ts';

const DEAD_PID = 2_147_483_000;

describe('takeLockFile', () => {
  it('takes a lock whose holder died and leaves no stale copy behind', () => {
    const dir = tempDir('lock');
    const file = path.join(dir, 'erza.lock');
    fs.writeFileSync(file, JSON.stringify({ pid: DEAD_PID }));
    expect(takeLockFile(file, process.pid)).toEqual({ taken: 'over', from: DEAD_PID });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).pid).toBe(process.pid);
    expect(fs.readdirSync(dir)).toEqual(['erza.lock']);
  });

  it('does not take the lock when another starter created it first', () => {
    const dir = tempDir('lock-race');
    const file = path.join(dir, 'erza.lock');
    fs.writeFileSync(file, JSON.stringify({ pid: DEAD_PID }));
    const real = fs.renameSync;
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { real(from, to); fs.writeFileSync(file, JSON.stringify({ pid: process.pid })); }) as typeof fs.renameSync;
    try { expect(takeLockFile(file, 4242)).toEqual({ taken: false, holder: process.pid }); } finally { fs.renameSync = real; }
  });
});
