import { describe, expect, it } from 'vitest';
import { claudeFloorHook, readTarget, unattendedSources } from '../../server/src/features/sessions/providers/claude.ts';

const limits = { outputChars: 2_000, summaryChars: 300 };
const call = (hook: ReturnType<typeof claudeFloorHook>, input: Record<string, unknown>) => hook(input as never, undefined, { signal: new AbortController().signal });

describe('the floor hook ERZA gives Claude Code in every mode', () => {
  it('refuses what the floor refuses, with its reason, and lets the rest go on to the permission mode', async () => {
    const seen: string[] = [];
    const hook = claudeFloorHook({ floor: (tool, _summary, detail) => { seen.push(`${tool}:${detail?.command}`); return detail?.command?.includes('rm -rf ~') ? 'ERZA never runs this' : null; } }, limits);
    expect(await call(hook, { tool_name: 'Bash', tool_input: { command: 'rm -rf ~' } })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'ERZA never runs this' } });
    expect(await call(hook, { tool_name: 'Bash', tool_input: { command: 'npm test' } })).toEqual({});
    expect(seen).toEqual(['Bash:rm -rf ~', 'Bash:npm test']);
  });

  it('refuses when the check itself fails, since a hook that throws lets the call through', async () => {
    const hook = claudeFloorHook({ floor: () => { throw new Error('broken'); } }, limits);
    expect(await call(hook, { tool_name: 'Bash', tool_input: { command: 'ls' } })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
  });
});

describe('settings an unattended Claude run loads', () => {
  const ctx = (projectSettings?: boolean) => { const logs: string[] = []; return { logs, c: { ...(projectSettings ? { projectSettings } : {}), emit: (e: { kind: string; text?: string }) => { logs.push(e.text ?? ''); } } as never }; };

  it('drops project and local settings, and says why, until the folder is accepted', () => {
    const { logs, c } = ctx();
    expect(unattendedSources(['user', 'project', 'local'], c)).toEqual(['user']);
    expect(logs[0]).toContain('not accepted');
  });

  it('keeps the configured sources once accepted, and says nothing when none were asked for', () => {
    const a = ctx(true);
    expect(unattendedSources(['project', 'local'], a.c)).toEqual(['project', 'local']);
    const b = ctx();
    expect(unattendedSources(['user'], b.c)).toEqual(['user']);
    expect(unattendedSources(null, b.c)).toBeNull();
    expect(a.logs.length + b.logs.length).toBe(0);
  });
});

describe('which paths a tool call reads', () => {
  it('names the path of Read, NotebookRead, Grep and Glob, and nothing for other tools or a missing path', () => {
    expect(readTarget('Read', { file_path: '/a' })).toEqual(['/a']);
    expect(readTarget('NotebookRead', { notebook_path: '/n.ipynb' })).toEqual(['/n.ipynb']);
    expect(readTarget('Grep', { pattern: 'x', path: '/d' })).toEqual(['/d']);
    expect(readTarget('Glob', { pattern: '*', path: '/d' })).toEqual(['/d']);
    expect(readTarget('Grep', { pattern: 'x' })).toBeUndefined();
    expect(readTarget('Bash', { path: '/d' })).toBeUndefined();
  });
});
