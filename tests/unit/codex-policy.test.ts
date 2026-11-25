import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { commandDanger } from '../../server/src/features/sessions/danger.ts';
import { LAUNCHERS, PRIVILEGE } from '../../server/src/features/sessions/floor-commands.ts';
import { codexEnv } from '../../server/src/features/sessions/providers/codex-app-server.ts';
import { codexFullAccessAllowed, dataEntries, codexGuardConfig, codexRules, governCodexTurn, policyRules, POLICY_FILE } from '../../server/src/features/sessions/providers/codex-policy.ts';
import { createCodexProvider } from '../../server/src/features/sessions/providers/codex.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { removeTree, tempDir, testCodexPolicy } from '../support/fixture.ts';

const places = { host: '127.0.0.1', port: 4517, dataDir: String.raw`C:\Users\x\AppData\Roaming\erza` };
const rules = policyRules(places);
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

// Codex's own matching: a rule fires when its tokens equal the start of the command, a list token offering alternatives.
const forbidden = (...argv: string[]) => rules.some(({ pattern }) => pattern.length <= argv.length && pattern.every((t, i) => (Array.isArray(t) ? t.includes(argv[i]) : t === argv[i])));
const ctx = (over: Partial<TurnContext>): TurnContext => ({ root: '.', prompt: 'x', mode: 'danger-full-access', resume: null, mcpServers: [], signal: new AbortController().signal, emit: () => {}, requestApproval: async () => 'allow' as never, ...over });

describe('translating the floor into Codex rules', () => {
  it.each([
    ['git', 'push', 'origin', 'main'], ['git', 'reset', '--hard'], ['git', 'branch', '-D', 'x'], ['git.exe', 'clean', '-fd'],
    ['schtasks', '/create', '/tn', 'x'], ['schtasks.exe', '/CREATE'], ['reg', 'add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'], ['sc', 'create', 'svc'], ['Register-ScheduledTask'],
    ['wsl', 'rm', '-rf', '~'], ['powershell', '-EncodedCommand', 'abc'], ['pwsh', '-NoProfile', '-enc', 'abc'], ['Start-Process', 'calc'], ['runas', '/user:x', 'cmd'],
    ['rm', '-rf', '/'], ['rm', '-rf', '~'], ['Remove-Item', '-Recurse', '-Force', 'C:\\'], ['rd', '/s', '/q', 'D:\\'], ['format', 'C:'],
    ['printenv'], ['Get-ChildItem', 'env:'], ['cat', String.raw`C:\Users\x\AppData\Roaming\erza\api-provider-keys.json`], ['Get-Content', '-Path', 'C:/Users/x/AppData/Roaming/erza'],
  ])('forbids %s', (...argv) => { expect(forbidden(...argv)).toBe(true); });

  it.each([
    ['git', 'status'], ['git', 'commit', '-m', 'x'], ['git', 'reset', '--soft', 'HEAD~1'], ['schtasks', '/query'], ['rm', '-rf', './build'], ['rm', 'file.txt'],
    ['npm', 'test'], ['cat', 'README.md'], ['powershell', '-Command', 'ls'], ['reg', 'query', 'HKCU'],
  ])('leaves %s alone', (...argv) => { expect(forbidden(...argv)).toBe(false); });

  it('forbids Run-key writes and every enumerated data-folder entry in both slash spellings', () => {
    expect(forbidden('New-ItemProperty', '-Path', ['HKCU:', 'Software', 'Microsoft', 'Windows', 'CurrentVersion', 'Run'].join(String.fromCharCode(92)))).toBe(true);
    expect(forbidden('set-itemproperty', ['Registry::HKEY_LOCAL_MACHINE', 'Software', 'Microsoft', 'Windows', 'CurrentVersion', 'RunOnce'].join(String.fromCharCode(92)))).toBe(true);
    const dataDir = tempDir('codex-data');
    dirs.push(dataDir);
    fs.writeFileSync(path.join(dataDir, 'token'), 't');
    fs.mkdirSync(path.join(dataDir, 'vault'));
    fs.writeFileSync(path.join(dataDir, 'vault', 'k.json'), '{}');
    expect(dataEntries(dataDir, 50).sort()).toEqual(['token', 'vault', path.join('vault', 'k.json')].sort());
    const withEntries = policyRules({ ...places, dataDir }, dataEntries(dataDir, 50));
    const hit = (...argv: string[]) => withEntries.some(({ pattern }) => pattern.length <= argv.length && pattern.every((t, i) => (Array.isArray(t) ? t.includes(argv[i]) : t === argv[i])));
    for (const f of [path.join(dataDir, 'token'), path.join(dataDir, 'vault', 'k.json')]) {
      expect(hit('cat', f)).toBe(true);
      expect(hit('Copy-Item', f.replaceAll(String.fromCharCode(92), '/'))).toBe(true);
    }
    expect(dataEntries(dataDir, 1)).toHaveLength(1);
  });

  it('reads its programs from the lists the floor itself uses', () => {
    for (const name of [...LAUNCHERS, ...PRIVILEGE]) {
      expect(commandDanger(`${name} x`, { maxChars: 1_000, parseChars: 10_000 })).not.toBeNull();
      expect(forbidden(name, 'x')).toBe(true);
    }
  });

  it('writes one prefix_rule line per rule, each forbidden and carrying its reason', () => {
    const lines = codexRules(places).trimEnd().split('\n');
    expect(lines).toHaveLength(rules.length);
    expect(lines.every((l) => l.startsWith('prefix_rule(pattern=[') && l.includes('decision="forbidden"') && l.includes('ERZA never runs this: '))).toBe(true);
    expect(lines.join('\n')).toContain(JSON.stringify(String.raw`C:\Users\x\AppData\Roaming\erza\api-provider-keys.json`));
  });
});

describe('launching Codex under the policy', () => {
  it('puts full access in an ERZA-owned home that holds the rule file, and leaves other modes in the person\'s', () => {
    const policy = testCodexPolicy();
    dirs.push(policy.home);
    const full = governCodexTurn(ctx({}), policy);
    expect(full.launch?.home).toBe(policy.home);
    expect(codexEnv(full)).toMatchObject({ CODEX_HOME: policy.home });
    expect(fs.readFileSync(path.join(policy.home, POLICY_FILE), 'utf8')).toBe(codexRules(policy.places));
    const plain = ctx({ mode: 'workspace-write' });
    expect(governCodexTurn(plain, policy)).toBe(plain);
  });

  it('also writes the rules into a home the run already has', () => {
    const policy = testCodexPolicy();
    const home = tempDir('codex-profile');
    dirs.push(policy.home, home);
    const g = governCodexTurn(ctx({ mode: 'workspace-write', launch: { home } }), policy);
    expect(g.launch?.home).toBe(home);
    expect(fs.existsSync(path.join(home, POLICY_FILE))).toBe(true);
  });

  it('refuses full access when the rule file cannot be written, and runs nothing', async () => {
    const blocker = path.join(tempDir('codex-blocked'), 'file');
    fs.writeFileSync(blocker, 'x');
    dirs.push(path.dirname(blocker));
    const policy = { ...testCodexPolicy(), home: blocker };
    expect(codexFullAccessAllowed(policy, blocker).allowed).toBe(false);
    expect(() => governCodexTurn(ctx({}), policy)).toThrow(/Full access was not started/);
    const provider = createCodexProvider({ agentEnv: passEnv, policy, executable: () => null, model: null, limits: { outputChars: 100, summaryChars: 50 }, transport: 'app-server', startupTimeoutMs: 1, stopGraceMs: 1, clientName: 't', launch: { command: 'does-not-exist', args: [] } });
    await expect(provider.runTurn(ctx({}))).rejects.toThrow(/Full access was not started/);
  });

  it('keeps ACC_* out of what commands see, and the workspace sandbox off the network unless allowed', () => {
    expect(codexGuardConfig('workspace-write', { workspaceNetwork: false })).toEqual({ shell_environment_policy: { exclude: ['ACC_*'] }, sandbox_workspace_write: { network_access: false } });
    expect(codexGuardConfig('workspace-write', { workspaceNetwork: true })).toMatchObject({ sandbox_workspace_write: { network_access: true } });
    expect(codexGuardConfig('read-only', { workspaceNetwork: false })).toEqual({ shell_environment_policy: { exclude: ['ACC_*'] } });
  });
});
