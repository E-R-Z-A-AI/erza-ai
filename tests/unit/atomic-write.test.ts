import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeAtomic } from '../../server/src/shared/atomic-write.ts';
import { tempDir } from '../support/fixture.ts';

const locked = (code: string) => Object.assign(new Error(code), { code });

describe('writeAtomic', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('retries a rename that Windows refuses for a moment, and the file ends up whole', () => {
    const file = path.join(tempDir('atomic'), 'state.json');
    const real = fs.renameSync;
    let refusals = 2;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => { if (refusals-- > 0) throw locked('EPERM'); real(from, to); });
    writeAtomic(file, '{"ok":true}');
    expect(fs.readFileSync(file, 'utf8')).toBe('{"ok":true}');
    expect(fs.readdirSync(path.dirname(file))).toEqual(['state.json']);
  });

  it('gives up on a lock that never clears, leaves no temp file and keeps the old contents', () => {
    const dir = tempDir('atomic-stuck');
    const file = path.join(dir, 'state.json');
    fs.writeFileSync(file, 'old');
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw locked('EBUSY'); });
    expect(() => writeAtomic(file, 'new')).toThrow('EBUSY');
    expect(fs.readFileSync(file, 'utf8')).toBe('old');
    expect(fs.readdirSync(dir)).toEqual(['state.json']);
  });

  it('does not retry an error that is not a passing lock', () => {
    const file = path.join(tempDir('atomic-other'), 'state.json');
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw locked('ENOSPC'); });
    expect(() => writeAtomic(file, 'x')).toThrow('ENOSPC');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('flushes the file to disk before the rename', () => {
    const file = path.join(tempDir('atomic-sync'), 'state.json');
    const order: string[] = [];
    const sync = fs.fsyncSync;
    const rename = fs.renameSync;
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => { order.push('fsync'); sync(fd); });
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => { order.push('rename'); rename(from, to); });
    writeAtomic(file, 'x');
    expect(order).toEqual(['fsync', 'rename']);
  });
});
