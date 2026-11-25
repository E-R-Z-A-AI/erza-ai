import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { blockedHooks, convertUserHook, powershellVersion, whyBlocked } from '../../server/src/features/sandbox/hooks.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const LAUNCHER = 'C:\\Users\\me\\.claude\\skills\\x\\scripts\\tool';
const quoted = `"${LAUNCHER.replace(/\\/g, '\\\\')}"`;
const guarded = `[ ! -f ${quoted} ] || ${quoted} hook`;
const exists = (f: string) => f === `${LAUNCHER}.cmd` || f === 'npm.cmd';
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) removeTree(d); });

function setup(user: unknown, project?: unknown) {
  const claudeDir = tempDir('claude-home');
  const root = tempDir('project');
  dirs.push(claudeDir, root);
  fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify(user));
  if (project) { fs.mkdirSync(path.join(root, '.claude')); fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify(project)); }
  return { claudeDir, root };
}

describe('which hooks cannot run inside isolation', () => {
  it('flags hooks that run through Git Bash or start a Unix shell, and leaves PowerShell and direct programs alone', () => {
    expect(whyBlocked({ type: 'command', command: 'echo hi' })).toMatch(/Git Bash/);
    expect(whyBlocked({ type: 'command', command: 'echo hi', shell: 'powershell' })).toBeNull();
    expect(whyBlocked({ type: 'command', command: 'node', args: ['x.js'] })).toBeNull();
    expect(whyBlocked({ type: 'command', command: 'C:/Program Files/Git/usr/bin/bash.exe', args: ['-c', 'x'] })).toMatch(/Unix shell/);
    expect(whyBlocked({ type: 'command', command: 'wsl', args: ['ls'] })).toMatch(/Unix shell/);
    expect(whyBlocked({ type: 'prompt', prompt: 'x' })).toBeNull();
  });

  it('lists them from the user and project settings with event, file and secrets hidden', () => {
    const { claudeDir, root } = setup(
      { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: guarded }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'pwsh -File g.ps1', shell: 'powershell' }] }] } },
      { hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'API_KEY=sk-ant-abcdefghijklmnopqrstuvwxyz0123 ./notify.sh' }] }] } },
    );
    const found = blockedHooks(claudeDir, root, 100_000, exists);
    expect(found.map((h) => [h.source, h.event, h.ref])).toEqual([['user', 'Stop', 'Stop/0/0'], ['project', 'PostToolUse', 'PostToolUse/0/0']]);
    expect(found[1]!.command).not.toContain('sk-ant-');
    expect(found[1]!.powershell).toBeNull();
    expect(found[0]!.powershell).toBe(`if (Test-Path -LiteralPath '${LAUNCHER}.cmd') { & '${LAUNCHER}.cmd' hook; exit $LASTEXITCODE }`);
    expect(found[0]!.reason).toMatch(/Windows isolation cannot start Git Bash/);
  });

  it('finds nothing when there are no settings files', () => {
    const claudeDir = tempDir('empty-home');
    dirs.push(claudeDir);
    expect(blockedHooks(claudeDir, claudeDir, 100_000)).toEqual([]);
  });
});

describe('the PowerShell version ERZA suggests', () => {
  it('carries over a guarded launcher and a plain program, and nothing it cannot carry exactly', () => {
    expect(powershellVersion('npm test', exists)).toBe("& 'npm.cmd' test; exit $LASTEXITCODE");
    expect(powershellVersion('"C:\\\\tools\\\\run.exe" --fast', exists)).toBe("& 'C:\\tools\\run.exe' --fast; exit $LASTEXITCODE");
    expect(powershellVersion('cat x | grep y', exists)).toBeNull();
    expect(powershellVersion('./notify.sh', exists)).toBeNull();
    expect(powershellVersion('[ -f "a" ] || "a" hook', exists)).toBeNull();
    expect(powershellVersion('[ ! -f "a" ] || "b" hook', () => true)).toBeNull();
  });

  it('rewrites only the chosen user-level hook, marks it PowerShell, and keeps the rest of the file', () => {
    const { claudeDir } = setup({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: guarded, timeout: 30 }] }] } });
    const done = convertUserHook(claudeDir, 'Stop/0/0', 100_000, exists);
    expect(done.after).toContain('Test-Path');
    const saved = JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'));
    expect(saved.model).toBe('opus');
    expect(saved.hooks.Stop[0].hooks[0]).toMatchObject({ type: 'command', shell: 'powershell', timeout: 30, command: done.after });
    expect(() => convertUserHook(claudeDir, 'Stop/0/0', 100_000, exists)).toThrow(/no longer|already runs/);
    expect(() => convertUserHook(claudeDir, 'Nope/0/0', 100_000, exists)).toThrow();
  });

  it('refuses a hook it cannot carry over', () => {
    const { claudeDir } = setup({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'cat x | grep y' }] }] } });
    expect(() => convertUserHook(claudeDir, 'Stop/0/0', 100_000, exists)).toThrow(/cannot write a PowerShell version/);
  });
});
