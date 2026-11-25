import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandDanger } from '../../server/src/features/sessions/danger.ts';
import { screenRequest } from '../../server/src/features/sessions/protected.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const config = loadConfig(isolatedEnv(tempDir('soft-delete-env')));
const inside = (t: string) => !/^([a-z]:)?[\\/]|^\.\./i.test(t);
const soft = (command: string) => commandDanger(command, { maxChars: 20_000, parseChars: 200_000, inside, posix: true })?.soft;

describe('a recursive delete inside the project', () => {
  it('reads as soft for plain targets', () => {
    expect(soft('rm -rf dist')).toEqual(['recursive delete']);
    expect(soft('Remove-Item -Recurse -Force build\\cache')).toEqual(['recursive delete']);
  });

  it.each([
    'Remove-Item build -Path:C:\\Users -Recurse', 'Remove-Item build -LiteralPath:C:\\Users -Recurse', 'rm -rf build --one-file-system=x',
    'Remove-Item build,C:\\Users -Recurse', 'Remove-Item (Get-Item C:\\Users) -Recurse', 'Remove-Item @("C:\\Users") -Recurse',
    'Remove-Item HKCU:\\Software\\x -Recurse', 'Remove-Item env:PATH -Recurse', 'rm -rf build!x', 'rm -rf a#b',
    'rm -rf build; Get-ChildItem -Recurse C:\\Users | Remove-Item', 'rm -rf build; rm C:\\Windows\\x.dll', 'Push-Location ..; Remove-Item -Recurse build',
  ])('is not soft when a target hides or leaves the project: %s', (command) => {
    expect(soft(command)).toBeUndefined();
  });
});

describe('a recursive delete of a folder holding a junction', () => {
  const root = tempDir('soft-delete-root');
  const away = tempDir('soft-delete-away');
  fs.mkdirSync(path.join(root, 'build'), { recursive: true });
  fs.mkdirSync(path.join(root, 'plain', 'sub'), { recursive: true });
  fs.symlinkSync(away, path.join(root, 'build', 'link'), 'junction');
  const screen = (tool: string, command: string) => screenRequest(tool, command, { command, cwd: root }, root, config)?.soft;

  it('is not soft where PowerShell runs the delete, which follows the junction', () => {
    expect(screen('PowerShell', 'Remove-Item -Recurse -Force build')).toBeUndefined();
    expect(screen('Bash', 'powershell -c "Remove-Item -Recurse build"')).toBeUndefined();
    expect(screen('command', 'rm -r build')).toBeUndefined();
  });

  it('stays soft for a folder without one, and for rm in a POSIX shell, which removes the link only', () => {
    expect(screen('PowerShell', 'Remove-Item -Recurse -Force plain')).toEqual(['recursive delete']);
    expect(screen('Bash', 'rm -rf build')).toEqual(['recursive delete']);
  });

  it('is not soft when the target itself sits under a junction inside the project', () => {
    expect(screen('PowerShell', 'Remove-Item -Recurse build\\link\\x')).toBeUndefined();
  });
});

describe('a relative delete target', () => {
  const root = tempDir('soft-delete-cwd');
  fs.mkdirSync(path.join(root, 'sub', 'dist'), { recursive: true });
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  const screen = (command: string, cwd?: string) => screenRequest('Bash', command, { command, ...(cwd ? { cwd } : {}) }, root, config)?.soft;

  it('is read against the folder the command runs in, and soft only when that is the project folder', () => {
    expect(screen('rm -rf dist', root)).toEqual(['recursive delete']);
    expect(screen('rm -rf dist', path.join(root, 'sub'))).toBeUndefined();
    expect(screen('rm -rf dist')).toBeUndefined();
  });

  it('is not needed for an absolute target inside the project', () => {
    expect(screen(`rm -rf ${path.join(root, 'dist')}`)).toEqual(['recursive delete']);
  });
});
