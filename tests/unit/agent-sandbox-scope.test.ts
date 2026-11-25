import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ProviderMode, RuntimeSandbox } from '../../contracts/api.ts';
import type { MxcChild, MxcModule } from '../../server/src/features/sandbox/mxc-process.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/service.ts';
import { claudeFloorHook, failClosed, hookDidNotRun } from '../../server/src/features/sessions/providers/claude.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const there: RuntimeSandbox = { available: true, backend: 'mxc', reason: '' };
const plain: ProviderMode = { value: 'default', label: 'Ask before acting', note: '' };
const plan: ProviderMode = { value: 'plan', label: 'Plan', note: '' };
const bypass: ProviderMode = { value: 'bypassPermissions', label: 'Bypass permissions', note: '', dangerous: true };

const child = (): MxcChild => ({ id: 1, standardInput: new PassThrough(), standardOutput: new PassThrough(), standardError: new PassThrough(), wait: async () => ({ exitCode: 0, timedOut: false }), kill() {}, dispose() {} });
const up: MxcModule = { getPlatformSupport: () => ({ isSupported: true, availableMethods: ['processcontainer'] }), probe: async () => ({ tier: 'base-container' }), spawn: async () => child() };

const BEFORE = new Date('2026-12-05T23:59:00').getTime();
const FROM = new Date('2026-12-06T00:00:00').getTime();

function make(extra: Record<string, string>, module: MxcModule | null = up, exists: (f: string) => boolean = () => false, now = BEFORE): AgentSandbox {
  const config = loadConfig({ ACC_DATA_DIR: 'C:/Users/me/AppData/Local/agent-command-center', ...extra });
  return new AgentSandbox(config, { dataDir: config.dataDir, appRoot: 'C:/erza', load: async () => module, codex: async () => there, platform: 'win32', exists, now: () => now });
}
const base = { root: 'D:/work/project', mcpServers: [] };

describe('which sessions the sandbox covers', () => {
  it('defaults to risky: an ordinary session runs unsandboxed and quietly, keeping Bash', async () => {
    expect(loadConfig({}).agentSandboxScope).toBe('risky');
    const prepared = await make({ ACC_AGENT_SANDBOX: 'preferred' }).prepare('claude', { ...base, mode: plain });
    expect(prepared?.claude).toBeUndefined();
    expect(prepared?.stamp).toMatchObject({ active: false, quiet: true });
  });

  it('covers bypass and unattended runs by default, and everything under scope all or required', async () => {
    expect((await make({}).prepare('claude', { ...base, mode: bypass }))?.stamp.active).toBe(true);
    expect((await make({}).prepare('claude', { ...base, mode: plain, unattended: true }))?.stamp.active).toBe(true);
    expect((await make({ ACC_AGENT_SANDBOX_SCOPE: 'all' }).prepare('claude', { ...base, mode: plain }))?.stamp.active).toBe(true);
    expect((await make({ ACC_AGENT_SANDBOX: 'required' }).prepare('claude', { ...base, mode: plain }))?.stamp.active).toBe(true);
    await expect(make({ ACC_AGENT_SANDBOX: 'required' }, null).prepare('claude', { ...base, mode: plain })).rejects.toThrow(/required/);
  });

  it('does not let an unattended run start without the sandbox unless the owner stored the opt-out', async () => {
    await expect(make({}, null).prepare('claude', { ...base, mode: plain, unattended: true })).rejects.toThrow(/unattended run.*does not start.*ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT/s);
    await expect(make({ ACC_AGENT_SANDBOX: 'off' }).prepare('claude', { ...base, mode: plain, unattended: true })).rejects.toThrow(/unattended run.*does not start/);
    const allowed = await make({ ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT: '1' }, null).prepare('claude', { ...base, mode: plain, unattended: true });
    expect(allowed?.stamp.active).toBe(false);
    expect(allowed?.stamp.quiet).toBeUndefined();
  });

  it('from the required date refuses an unattended run that writes without the sandbox even with the opt-out, and leaves read-only runs alone', async () => {
    const optOut = { ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT: '1' };
    expect((await make(optOut, null, undefined, BEFORE).prepare('claude', { ...base, mode: plain, unattended: true }))?.stamp.active).toBe(false);
    for (const extra of [optOut, { ...optOut, ACC_AGENT_SANDBOX: 'off' }]) {
      await expect(make(extra, null, undefined, FROM).prepare('claude', { ...base, mode: plain, unattended: true })).rejects.toThrow(/since 2026-12-06 an unattended run that can change files starts only inside the sandbox/);
      await expect(make(extra, null, undefined, FROM).prepare('claude', { ...base, mode: bypass, unattended: true })).rejects.toThrow(/since 2026-12-06/);
      expect((await make(extra, null, undefined, FROM).prepare('claude', { ...base, mode: plan, unattended: true }))?.stamp.active).toBe(false);
    }
    expect((await make(optOut, up, undefined, FROM).prepare('claude', { ...base, mode: plain, unattended: true }))?.stamp.active).toBe(true);
    expect((await make({}, null, undefined, FROM).prepare('claude', { ...base, mode: plain }))?.stamp.quiet).toBe(true);
    const later = make({ ...optOut, ACC_AGENT_SANDBOX_UNATTENDED_REQUIRED_FROM: '2027-01-01' }, null, undefined, FROM);
    expect((await later.prepare('claude', { ...base, mode: plain, unattended: true }))?.stamp.active).toBe(false);
    expect(await make({}, null, undefined, BEFORE).status()).toMatchObject({ unattendedRequiredFrom: '2026-12-06', unattendedRequired: false });
    expect(await make({}, null, undefined, FROM).status()).toMatchObject({ unattendedRequired: true });
    expect(() => loadConfig({ ACC_AGENT_SANDBOX_UNATTENDED_REQUIRED_FROM: 'soon' })).toThrow(/must be a date/);
  });

  it('starts an unattended read-only run without the sandbox, saying so, while a run that writes stays refused', async () => {
    for (const extra of [{}, { ACC_AGENT_SANDBOX: 'off' }] as Record<string, string>[]) {
      const started = await make(extra, null).prepare('claude', { ...base, mode: plan, unattended: true });
      expect(started?.stamp.active).toBe(false);
      expect(started?.stamp.quiet).toBeUndefined();
      expect(started?.stamp.note).toContain('Not sandboxed');
      await expect(make(extra, null).prepare('claude', { ...base, mode: bypass, unattended: true })).rejects.toThrow(/unattended run that can change files/);
    }
    expect((await make({}).prepare('claude', { ...base, mode: plan, unattended: true }))?.stamp.active).toBe(true);
    await expect(make({ ACC_EXECUTOR_READ_ONLY_MODES: 'read-only' }, null).prepare('claude', { ...base, mode: plan, unattended: true })).rejects.toThrow(/unattended run/);
  });

  it('does not run a risky attended session unsandboxed quietly: the stamp says so for the warning', async () => {
    const prepared = await make({}, null).prepare('claude', { ...base, mode: bypass });
    expect(prepared?.stamp.active).toBe(false);
    expect(prepared?.stamp.quiet).toBeUndefined();
    expect(prepared?.stamp.note).toContain('Not sandboxed');
  });

  it('refuses a session that escalated while unsandboxed when the sandbox is missing, and sandboxes it when present', async () => {
    await expect(make({}, null).prepare('claude', { ...base, mode: plain, risky: true, strict: true })).rejects.toThrow(/moved into a mode that acts without asking/);
    expect((await make({}).prepare('claude', { ...base, mode: plain, risky: true, strict: true }))?.stamp.active).toBe(true);
  });

  it('tells the agent Bash is gone, and prefers PowerShell 7 from its MSI folder when it is there', async () => {
    const without = await make({ ACC_AGENT_SANDBOX: 'required' }).prepare('claude', { ...base, mode: plain });
    expect(without?.claude?.instructions).toMatch(/Bash tool is unavailable.*PowerShell 5\.1/);
    const seven = await make({ ACC_AGENT_SANDBOX: 'required' }, up, () => true).prepare('claude', { ...base, mode: plain });
    expect(seven?.claude?.instructions).toContain('PowerShell 7');
  });
});

describe('a hook that cannot run inside the sandbox', () => {
  const hook = (over: Record<string, unknown>) => ({ kind: 'hook' as const, event: 'PreToolUse', name: 'guard', outcome: 'error', exitCode: 1, output: '', ...over });

  it('is told apart from a hook that ran and said no', () => {
    expect(hookDidNotRun(hook({ exitCode: 66 }))).toBe(true);
    expect(hookDidNotRun(hook({ exitCode: null }))).toBe(true);
    expect(hookDidNotRun(hook({ exitCode: 2 }))).toBe(false);
    expect(hookDidNotRun(hook({ outcome: 'success', exitCode: 0 }))).toBe(false);
    expect(hookDidNotRun(hook({ event: 'SessionStart' }))).toBe(false);
    expect(hookDidNotRun({ kind: 'log', text: 'x' })).toBe(false);
  });

  it('refuses every call once one failed, and defers to the floor before', async () => {
    let failure: string | null = null;
    const guarded = failClosed({ floor: (tool) => (tool === 'Bash' ? 'floor says no' : null) }, () => failure);
    const run = (tool: string) => claudeFloorHook(guarded, { outputChars: 100, summaryChars: 100 })({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: {} } as never, undefined, { signal: new AbortController().signal });
    expect(await run('Read')).toEqual({});
    expect(await run('Bash')).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'floor says no' } });
    failure = 'A hook could not run inside the sandbox.';
    expect(await run('Read')).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: failure } });
  });
});
