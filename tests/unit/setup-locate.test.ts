import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SetupRow } from '../../contracts/api.ts';
import { foundElsewhere, locate, searchDirs } from '../../server/src/features/setup/locate.ts';
import { tempDir } from '../support/fixture.ts';

const put = (file: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, ''); };
const row = (id: string, state: SetupRow['state'], over: Partial<SetupRow> = {}): SetupRow =>
  ({ id, label: id, need: 'recommended', state, detail: 'not found', install: { command: `winget install ${id}`, page: 'https://x', elevates: false }, signIn: null, hint: `install ${id}`, download: null, off: false, ...over });

function world() {
  const programFiles = tempDir('locate-pf');
  const links = tempDir('locate-links');
  const npm = tempDir('locate-npm');
  put(path.join(programFiles, 'Git', 'cmd', 'git.exe'));
  put(path.join(programFiles, 'Docker', 'Docker', 'resources', 'bin', 'docker.exe'));
  put(path.join(links, 'ollama.exe'));
  put(path.join(npm, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
  const ran: string[][] = [];
  const run = async (command: string, args: string[]) => {
    ran.push([command, ...args]);
    return { found: true, code: 0, out: 'v1.2.3\nmore' };
  };
  return { dirs: [programFiles, links, npm], programFiles, links, npm, ran, run };
}

describe('finding a program outside PATH', () => {
  it('expands %NAME% from the environment and drops a folder whose variable is unset', () => {
    expect(searchDirs(['%PF%', '%LAD%\\Programs', '%NOPE%\\x', '%PF%'], { PF: 'C:\\PF', LAD: 'C:\\L' })).toEqual(['C:\\PF', 'C:\\L\\Programs']);
  });

  it('looks in the usual install folders and says whether the folder is on PATH', () => {
    const w = world();
    expect(locate('git', w.dirs, '')).toEqual({ file: path.join(w.programFiles, 'Git', 'cmd', 'git.exe'), onPath: false });
    expect(locate('ollama', w.dirs, w.links)).toEqual({ file: path.join(w.links, 'ollama.exe'), onPath: true });
    expect(locate('pwsh', w.dirs, '')).toBeNull();
    expect(locate('__proto__', w.dirs, '')).toBeNull();
  });

  it('shows a found program as Found with its version and place, offers no install, and runs only --version', async () => {
    const w = world();
    const rows = await foundElsewhere([row('git', 'warn'), row('docker', 'skip'), row('pwsh', 'warn'), row('winget', 'pass', { detail: 'v1', install: null })], w.dirs, w.run, () => null);
    const git = rows[0];
    expect(git).toMatchObject({ state: 'pass', install: null, hint: null });
    expect(git.detail).toContain(path.join(w.programFiles, 'Git', 'cmd', 'git.exe'));
    expect(git.detail).toContain('(not on PATH)');
    expect(git.detail).toMatch(/1\.2\.3/);
    expect(rows[1]).toMatchObject({ state: 'pass', install: null });
    expect(rows[2]).toEqual(row('pwsh', 'warn'));
    expect(rows[3].detail).toBe('v1');
    expect(w.ran.every((r) => r.at(-1) === '--version')).toBe(true);
    expect(w.ran).toHaveLength(2);
  });

  it('runs an npm script through Node and offers to sign in to an agent found that way, never to download it', async () => {
    const w = world();
    const script = path.join(w.npm, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    const [codex, claude] = await foundElsewhere([row('codex', 'fail', { download: { package: 'p' } as never }), row('claude', 'warn', { detail: '2.0, not signed in' })], w.dirs, w.run, (id, file) => `${file} login`);
    expect(w.ran).toEqual([[process.execPath, script, '--version']]);
    expect(codex).toMatchObject({ state: 'warn', install: null, download: null, signIn: `${script} login` });
    expect(claude.detail).toBe('2.0, not signed in');
  });

  it('leaves the row as it was when the found program does not answer', async () => {
    const w = world();
    const [git] = await foundElsewhere([row('git', 'warn')], w.dirs, async () => ({ found: true, code: 1, out: 'boom' }), () => null);
    expect(git).toEqual(row('git', 'warn'));
  });
});
