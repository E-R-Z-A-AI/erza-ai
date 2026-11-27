import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { blockedHooks, convertUserHook, isolatedProjectSettings, isolatedUserSettings, powershellVersion, whyBlocked } from '../../server/src/features/sandbox/hooks.ts';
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

  it('lists them from the user and project settings with event, file and secrets hidden, leaving out user hooks ERZA carries over', () => {
    const { claudeDir, root } = setup(
      { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: guarded }] }], Notification: [{ hooks: [{ type: 'command', command: 'cat x | grep y' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'pwsh -File g.ps1', shell: 'powershell' }] }] } },
      { hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'API_KEY=sk-ant-abcdefghijklmnopqrstuvwxyz0123 ./notify.sh' }] }] } },
    );
    const found = blockedHooks(claudeDir, root, 100_000, exists);
    expect(found.map((h) => [h.source, h.event, h.ref])).toEqual([['user', 'Notification', 'Notification/0/0'], ['project', 'PostToolUse', 'PostToolUse/0/0']]);
    expect(found[1]!.command).not.toContain('sk-ant-');
    expect(found[1]!.powershell).toBeNull();
    expect(found[0]!.powershell).toBeNull();
    expect(found[0]!.reason).toMatch(/Windows isolation cannot start Git Bash/);
  });

  it('carries a user hook it can convert exactly into isolation as a PowerShell copy, leaving the file unchanged', () => {
    const { claudeDir } = setup({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: guarded, timeout: 30 }] }] } }, {});
    const file = path.join(claudeDir, 'settings.json');
    const before = fs.readFileSync(file, 'utf8');
    const got = isolatedUserSettings(claudeDir, 100_000, exists) as { model: string; hooks: { Stop: { hooks: Record<string, unknown>[] }[] } };
    expect(got.model).toBe('opus');
    expect(got.hooks.Stop[0]!.hooks[0]).toEqual({ type: 'command', command: `if (Test-Path -LiteralPath '${LAUNCHER}.cmd') { & '${LAUNCHER}.cmd' hook; exit $LASTEXITCODE }`, shell: 'powershell', timeout: 30 });
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(isolatedUserSettings(setup({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi', shell: 'powershell' }] }] } }, {}).claudeDir, 100_000, exists)).toBeNull();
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

describe("the harness kit's hooks inside isolation", () => {
  const kit = (name: string) => ({ type: 'command', command: 'git', args: ['-c', 'alias.harness-hook=!sh "${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/run"', 'harness-hook', name] });
  function kitProject(withScripts: boolean) {
    const root = tempDir('kit-project');
    dirs.push(root);
    fs.mkdirSync(path.join(root, '.claude', 'hooks'), { recursive: true });
    const settings = { permissions: { deny: ['Read(**/.env)'] }, hooks: { PreToolUse: [{ matcher: 'Edit|Write', hooks: [kit('guard-edits')] }], Stop: [{ hooks: [kit('completion-gate'), { type: 'command', command: 'node', args: ['x.js'] }] }] } };
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify(settings));
    if (withScripts) for (const n of ['guard-edits', 'completion-gate']) fs.writeFileSync(path.join(root, '.claude', 'hooks', `${n}.ps1`), 'exit 0');
    return root;
  }

  it('sees that a git alias starting with ! runs Git Bash, unless it is the kit launcher with its PowerShell twin', () => {
    const root = kitProject(true);
    expect(whyBlocked({ type: 'command', command: 'git', args: ['-c', 'alias.x=!sh run', 'x'] })).toMatch(/git alias/);
    expect(whyBlocked(kit('guard-edits'), root)).toBeNull();
    expect(whyBlocked(kit('guard-edits'))).toMatch(/git alias/);
    expect(whyBlocked({ type: 'command', command: 'git', args: ['status'] })).toBeNull();
  });

  it('starts each kit hook with PowerShell and keeps every other setting the project wrote', () => {
    const root = kitProject(true);
    const got = isolatedProjectSettings(root, { program: 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', windows: true }, 100_000) as { permissions: unknown; hooks: Record<string, { hooks: { command: string; args: string[] }[] }[]> };
    expect(got.permissions).toEqual({ deny: ['Read(**/.env)'] });
    expect(got.hooks.PreToolUse![0]!.hooks[0]).toEqual({ type: 'command', command: 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join('.claude', 'hooks', 'guard-edits.ps1')] });
    expect(got.hooks.Stop![0]!.hooks[1]).toEqual({ type: 'command', command: 'node', args: ['x.js'] });
    const seven = isolatedProjectSettings(root, { program: 'C:/pwsh/pwsh.exe', windows: false }, 100_000) as typeof got;
    expect(seven.hooks.Stop![0]!.hooks[0]!.args).toEqual(['-NoProfile', '-NonInteractive', '-File', path.join('.claude', 'hooks', 'completion-gate.ps1')]);
  });

  it('changes nothing when the PowerShell scripts are missing, so the hook still counts as one that cannot run', () => {
    const root = kitProject(false);
    expect(isolatedProjectSettings(root, { program: 'p.exe', windows: true }, 100_000)).toBeNull();
    expect(blockedHooks(tempDir('empty-home'), root, 100_000).map((h) => h.reason)).toEqual([expect.stringMatching(/git alias/), expect.stringMatching(/git alias/)]);
  });
});
