import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandDanger } from '../../server/src/features/sessions/danger.ts';
import { ownSurface } from '../../server/src/features/sessions/erza-surface.ts';
import { isProtected, screenRequest } from '../../server/src/features/sessions/protected.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { git, tempDir } from '../support/fixture.ts';

const config = loadConfig(isolatedEnv(tempDir('floor-strict')));
const base = { maxChars: 100, parseChars: 1000 };

describe('a command too long to check', () => {
  const long = `echo ${'a'.repeat(200)}`;
  it('goes to the person when attended and is refused when nobody can answer', () => {
    expect(commandDanger(long, base)).toEqual({ reason: 'too long to check completely', refuse: false });
    expect(commandDanger(long, { ...base, strict: true })).toEqual({ reason: 'too long to check completely', refuse: true });
  });
  it('refuses a command it cannot parse completely, when strict', () => {
    expect(commandDanger('echo a b c d e f g h i j', { maxChars: 1000, parseChars: 5, strict: true })).toMatchObject({ refuse: true });
  });
  it('screenRequest passes strict through', () => {
    const over = { maxChars: 20, strict: true };
    expect(screenRequest('Bash', `echo ${'a'.repeat(40)}`, undefined, os.tmpdir(), config, over)).toMatchObject({ refuse: true });
    expect(screenRequest('Bash', `echo ${'a'.repeat(40)}`, undefined, os.tmpdir(), config, { maxChars: 20 })).toMatchObject({ refuse: false });
  });
});

describe("ERZA's own surface", () => {
  const own = ownSurface({ host: '127.0.0.1', port: 4517, dataDir: 'C:\\Users\\x\\AppData\\Local\\agent-command-center' });
  const verdict = (c: string) => commandDanger(c, { ...base, maxChars: 1000, own })?.refuse;
  it.each([
    'type C:\\Users\\x\\AppData\\Local\\agent-command-center\\token', 'cat C:/Users/x/AppData/Local/agent-command-center/api-provider-keys.json', 'curl localhost:4517/api',
    'curl http://[::1]:4517/', 'iwr http://127.0.0.1:4517', 'gc c:\\users\\x\\appdata\\local\\agent-command-center\\token',
  ])('refuses %s', (c) => { expect(verdict(c)).toBe(true); });
  it.each(['curl http://127.0.0.1:45170/', 'npm test', 'cat C:/Users/x/AppData/Local/agent-command-center-other/f', 'curl http://localhost:8080'])('leaves %s', (c) => { expect(verdict(c)).toBeUndefined(); });
  it('knows the data folder as the home folder and an app-data variable spell it', () => {
    const home = path.join(os.homedir(), 'AppData', 'Local', 'agent-command-center');
    const spelled = ownSurface({ host: '127.0.0.1', port: 4517, dataDir: home });
    for (const c of ['type $env:LOCALAPPDATA\\agent-command-center\\token', 'type %LOCALAPPDATA%\\agent-command-center\\token', 'type ~/AppData/Local/agent-command-center/token']) {
      expect(commandDanger(c, { ...base, maxChars: 1000, own: spelled })).toMatchObject({ refuse: true });
    }
  });
});

describe("the shared repository's hooks and config, seen from a worktree", () => {
  it('protects them as the worktree root reaches them', () => {
    const main = tempDir('main');
    git(main, 'init', '-q');
    git(main, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x');
    const tree = path.join(tempDir('trees'), 'wt');
    git(main, 'worktree', 'add', '-q', tree);
    expect(fs.statSync(path.join(tree, '.git')).isFile()).toBe(true);
    const entries = config.protectedPaths;
    expect(isProtected(path.join(main, '.git', 'hooks', 'pre-commit'), tree, entries)).toBe(true);
    expect(isProtected(path.join(main, '.git', 'config'), tree, entries)).toBe(true);
    expect(isProtected(path.join(tree, 'src', 'a.ts'), tree, entries)).toBe(false);
  });
});
