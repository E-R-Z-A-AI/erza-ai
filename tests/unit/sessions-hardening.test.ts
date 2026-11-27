import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { ApprovalCoordinator, type TurnGate } from '../../server/src/features/sessions/approval-coordinator.ts';
import type { CommandRules } from '../../server/src/features/sessions/command-rules.ts';
import type { Live } from '../../server/src/features/sessions/live.ts';
import { WrittenPaths } from '../../server/src/features/sessions/written-paths.ts';
import type { DataGuard } from '../../server/src/features/data-guard/index.ts';
import { commandReads } from '../../server/src/features/data-guard/command-reads.ts';
import { linkedGitPaths } from '../../server/src/features/sandbox/policy.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/service.ts';
import { SandboxRefusal } from '../../server/src/features/sandbox/decision.ts';
import { geminiPolicy } from '../../server/src/features/sessions/providers/gemini-policy.ts';
import { grokDenyRules } from '../../server/src/features/sessions/providers/grok-rules.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

function setup(open: () => boolean) {
  const config = loadConfig({ ...isolatedEnv(tempDir('hardening')), ACC_GUARD_BREAKER_REFUSALS: '0' });
  const events: unknown[] = [];
  const live = { record: { id: 's1', projectId: 'p1', root: tempDir('hardening-root'), status: 'running', events: [], turn: 1 } as unknown as SessionRecord, abort: new AbortController(), approvals: new Map(), listeners: new Set(), grants: new Set(), written: new WrittenPaths(), guard: { screen: () => null } as unknown as DataGuard } as Live;
  const rules = { match: () => null, used: () => {}, offer: () => ({ pattern: 'x' }), kindOf: () => null } as unknown as CommandRules;
  const coordinator = new ApprovalCoordinator({ config, audit: () => {}, policy: () => undefined, trusted: () => false, runUnreadable: () => false, rules, emit: (_l, body) => events.push(body), asks: () => true, breaker: () => {} });
  const gate: TurnGate = { unattended: false, servers: [], signal: new AbortController().signal, open, runtime: { name: 'Test', approvals: true }, policy: { deniedTiers: [], dataGuard: { on: true, mode: 'block' } } };
  return { coordinator, live, gate, events };
}

describe('a turn the runtime survived', () => {
  it('has every call refused by the floor, whatever it is', () => {
    const { coordinator, live, gate } = setup(() => false);
    expect(coordinator.floor(live, gate)('Bash', 'ls', { command: 'ls' })).toBe('The turn was stopped.');
    expect(coordinator.floor(live, gate)('Write', 'a file', { paths: ['x.txt'] })).toBe('The turn was stopped.');
  });
});

describe('Allow always', () => {
  it('is offered for a plain command and not on a request that always asks the person', () => {
    const plain = setup(() => true);
    void plain.coordinator.request(plain.live, plain.gate)('Bash', 'npm test', new AbortController().signal, undefined, { command: 'npm test' });
    const asked = setup(() => true);
    void asked.coordinator.request(asked.live, asked.gate)('Bash', 'npm test', new AbortController().signal, undefined, { command: 'npm test', ask: 'person' });
    const pending = (s: ReturnType<typeof setup>) => s.events.find((e) => (e as { state?: string }).state === 'pending');
    expect(pending(plain)).toHaveProperty('suggest');
    expect(pending(asked)).not.toHaveProperty('suggest');
  });
});

describe('the data guard reads every word of a command', () => {
  it('still names a private file after many padding files', () => {
    const pad = Array.from({ length: 60 }, (_, i) => `f${i}.txt`).join(' ');
    expect(commandReads(`cat ${pad} ~/.ssh/id_rsa`)).toContain('~/.ssh/id_rsa');
  });
});

describe('reads of protected places for Grok and Gemini', () => {
  const protectedPaths = ['/home/me/.ssh', '.env', '.env.*', '!.env.example', '*.pem', '.claude/scripts'];
  const writeOnly = ['.claude/scripts'];

  it('Grok gets a read deny for each, but not for a write-only place', () => {
    const rules = grokDenyRules(protectedPaths, '/data', false, writeOnly);
    expect(rules).toEqual(expect.arrayContaining(['Read(/home/me/.ssh/**)', 'Read(**/.env)', 'Read(**/*.pem)']));
    expect(rules.some((r) => r.startsWith('Read(') && r.includes('.claude/scripts'))).toBe(false);
    expect(rules.some((r) => r.includes('.env.example'))).toBe(false);
  });

  it('Gemini refuses a read tool naming them, and an ordinary file passes', () => {
    const toml = geminiPolicy({ protectedPaths, writeOnly, dataDir: '/data', insensitive: false });
    const reads = [...toml.matchAll(/toolName = \[("read_file".*)\]\nargsPattern = '(.*)'/g)].map((m) => new RegExp(m[2]));
    expect(reads.length).toBeGreaterThan(3);
    const blocked = (args: unknown) => reads.some((re) => re.test(JSON.stringify(args)));
    for (const a of [{ file_path: '/home/me/.ssh/id_rsa' }, { file_path: 'src/.env' }, { file_path: '.env' }, { paths: ['a.ts', '/home/me/.ssh/config'] }, { file_path: 'keys/server.pem' }, { file_path: 'C:\\x\\.env.local' }]) expect(blocked(a), JSON.stringify(a)).toBe(true);
    for (const a of [{ file_path: 'src/main.ts' }, { file_path: 'docs/env.md' }, { file_path: '.claude/scripts/run.sh' }, { file_path: 'my.environment' }]) expect(blocked(a), JSON.stringify(a)).toBe(false);
  });
});

describe('a sandbox whose container package went missing after it was reported available', () => {
  const sandbox = (agentSandbox: string) => {
    const cfg = { ...loadConfig(isolatedEnv(tempDir('sb'))), agentSandbox, agentSandboxScope: 'all' } as never;
    let calls = 0;
    const load = async () => (++calls === 1 ? ({ getPlatformSupport: () => ({ isSupported: true, availableMethods: ['processcontainer'] }), probe: async () => ({ tier: 'x', probes: {} }) } as never) : null);
    return new AgentSandbox(cfg, { dataDir: tempDir('d'), appRoot: tempDir('a'), load, codex: async () => ({ available: false, backend: null, reason: '' }), platform: 'win32' });
  };
  const input = { root: tempDir('r'), mode: { value: 'acceptEdits', dangerous: false } as never, mcpServers: [] };

  it('refuses when isolation is required, unattended or dangerous, and runs plainly otherwise', async () => {
    await expect(sandbox('required').prepare('claude', input)).rejects.toBeInstanceOf(SandboxRefusal);
    await expect(sandbox('auto').prepare('claude', { ...input, unattended: true })).rejects.toBeInstanceOf(SandboxRefusal);
    await expect(sandbox('auto').prepare('claude', { ...input, mode: { value: 'bypassPermissions', dangerous: true } as never })).rejects.toBeInstanceOf(SandboxRefusal);
    expect((await sandbox('auto').prepare('claude', input))?.stamp.active).toBe(false);
  });
});

describe('git refs in a linked worktree', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
  const walk = (dir: string): string[] => { try { return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)); } catch { return []; } };
  const read = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

  it('opens only the session branch folder, and denies the other branches in it', () => {
    const base = tempDir('wt');
    const main = path.join(base, 'main');
    fs.mkdirSync(main);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'commit', '-q', '--allow-empty', '-m', 'one');
    for (const b of ['fix/other', 'fix/ours', 'unrelated']) git(main, 'branch', b);
    const wt = path.join(base, 'wt');
    git(main, 'worktree', 'add', '-q', wt, 'fix/ours');
    const got = linkedGitPaths(wt, read, walk);
    const at = (...p: string[]) => path.join(main, '.git', ...p);
    expect(got.write).toContain(at('refs', 'heads', 'fix'));
    for (const closed of [at('refs'), at('refs', 'heads'), at('refs', 'tags')]) expect(got.write).not.toContain(closed);
    expect(got.write).toContain(at('objects'));
    expect(got.deny).toContain(at('refs', 'heads', 'fix', 'other'));
    expect(got.deny).not.toContain(at('refs', 'heads', 'fix', 'ours'));
    expect(got.deny).not.toContain(at('refs', 'heads', 'unrelated'));
    git(wt, 'commit', '-q', '--allow-empty', '-m', 'two');
    expect(read(at('refs', 'heads', 'fix', 'ours'))).toBeTruthy();
  });

  it('opens no ref at all for a detached HEAD', () => {
    const base = tempDir('wt-detached');
    const admin = path.join(base, 'm', '.git', 'worktrees', 'w');
    const files: Record<string, string> = { [path.join(base, 'w', '.git')]: `gitdir: ${admin}`, [path.join(admin, 'HEAD')]: 'abc123\n', [path.join(admin, 'commondir')]: '../..' };
    const got = linkedGitPaths(path.join(base, 'w'), (f) => files[f] ?? null);
    expect(got.write.some((w) => /refs|logs/.test(path.relative(admin, w)))).toBe(false);
  });
});
