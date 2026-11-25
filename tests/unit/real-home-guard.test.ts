import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRealHome } from '../support/real-home-guard.ts';
import { tempDir } from '../support/fixture.ts';

describe('the real-home guard installed for every test file', () => {
  it('names the person\'s Claude, Codex and ERZA files as real, and temp folders as not', () => {
    expect(isRealHome(path.join(os.homedir(), '.claude.json'))).toBe(true);
    expect(isRealHome(path.join(os.homedir(), '.claude', 'CLAUDE.md'))).toBe(true);
    expect(isRealHome(path.join(os.homedir(), '.codex', 'config.toml'))).toBe(true);
    expect(isRealHome(path.join(os.homedir(), '.claude-other'))).toBe(false);
    expect(isRealHome(tempDir('guard'))).toBe(false);
  });

  it('refuses a write into a real file and lets writes elsewhere through', () => {
    // A folder that does not exist: should the guard ever be missing, the write fails with ENOENT and touches nothing.
    expect(() => fs.writeFileSync(path.join(os.homedir(), '.claude', 'erza-guard-probe', 'absent', 'x.txt'), '{}')).toThrow(/real file/);
    const file = path.join(tempDir('guard-ok'), 'x.txt');
    fs.writeFileSync(file, 'ok');
    expect(fs.readFileSync(file, 'utf8')).toBe('ok');
  });
});
