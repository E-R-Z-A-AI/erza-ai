import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { screenRequest } from '../../server/src/features/sessions/protected.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';

describe('reading ERZA\'s data folder', () => {
  const dataDir = tempDir('data');
  const root = tempDir('project');
  const config = loadConfig({ ACC_DATA_DIR: dataDir });

  it('is refused for the token and anything else under it', () => {
    for (const file of [path.join(dataDir, 'token'), path.join(dataDir, 'api-provider-keys.json'), path.join(dataDir, '..', path.basename(dataDir), 'token')]) {
      expect(screenRequest('Read', file, { reads: [file] }, root, config), file).toMatchObject({ refuse: true });
    }
  });

  it('leaves ordinary reads, and a session\'s own copy inside the data folder, alone', () => {
    expect(screenRequest('Read', 'a', { reads: [path.join(root, 'a.md')] }, root, config)).toBeNull();
    const copy = path.join(dataDir, 'isolation', 'one');
    expect(screenRequest('Read', 'a', { reads: [path.join(copy, 'a.md')] }, copy, config)).toBeNull();
  });
});

describe('a command that names the session\'s own worktree inside the data folder', () => {
  const dataDir = tempDir('data');
  const config = loadConfig({ ACC_DATA_DIR: dataDir });
  const copy = path.join(dataDir, 'worktrees', 'orders-1a2b');
  const forward = copy.replaceAll('\\', '/');
  const bash = (command: string) => screenRequest('Bash', command, { command }, copy, config);

  it('runs when it stays inside that folder, written either way', () => {
    for (const command of [`cd "${copy}"; grep -n "## " .agents/specs/08.md`, `cd ${forward} && git status`, `ls "${path.join(copy, 'src', 'Adapters')}"`]) {
      expect(bash(command)?.refuse ?? false, command).toBe(false);
    }
  });

  it('is still refused when it climbs out, names the data folder itself, another worktree, or the token', () => {
    for (const command of [
      `cat "${copy}/../../token"`, `type "${copy}\\..\\..\\token"`, `cd ${forward}/.. && ls`,
      `ls "${dataDir}"`, `cat "${path.join(dataDir, 'token')}"`, `ls "${path.join(dataDir, 'worktrees', 'other-9z')}"`,
      `cd "${copy}" && cat "${path.join(dataDir, 'api-provider-keys.json')}"`,
    ]) {
      expect(bash(command), command).toMatchObject({ refuse: true });
    }
  });

  it('gives no exemption to a session whose folder is outside the data folder', () => {
    const outside = tempDir('project');
    const command = `cd "${outside}" && cat "${path.join(dataDir, 'token')}"`;
    expect(screenRequest('Bash', command, { command }, outside, config)).toMatchObject({ refuse: true });
  });
});
