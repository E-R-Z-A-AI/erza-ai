import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';

describe('the folder for separate copies', () => {
  const dataDir = path.join(tempDir('iso-dir'), 'data');

  it('defaults to a folder next to the data folder, not inside it', () => {
    const config = loadConfig({ ACC_DATA_DIR: dataDir });
    expect(config.isolationDir).toBe(`${path.resolve(dataDir)}-worktrees`);
    expect(config.isolationLegacyDir).toBe(path.join(dataDir, 'worktrees'));
  });

  it.each([
    ['inside the data folder', path.join(dataDir, 'worktrees'), /data folder/],
    ['the data folder itself', dataDir, /data folder/],
    ['a parent of the data folder', path.dirname(dataDir), /data folder/],
    ['the home folder', os.homedir(), /home folder/],
    ['a drive root', path.parse(os.homedir()).root, /drive root/],
  ])('refuses %s at start', (_what, dir, why) => {
    expect(() => loadConfig({ ACC_DATA_DIR: dataDir, ACC_ISOLATION_DIR: dir })).toThrow(why);
  });

  it('refuses the temp folder at start', () => {
    const elsewhere = path.join(path.parse(os.tmpdir()).root, 'erza-data-not-made');
    expect(() => loadConfig({ ACC_DATA_DIR: elsewhere, ACC_ISOLATION_DIR: os.tmpdir() })).toThrow(/temp folder/);
  });
});
