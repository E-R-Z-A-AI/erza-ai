import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { sessionFor } from '../../server/src/features/artifacts/index.ts';
import { claudeSessionRule } from '../../server/src/features/sessions/providers/claude.ts';
import { claudeSkillName } from '../../server/src/features/sessions/providers/claude-skills.ts';
import { createCodexProvider } from '../../server/src/features/sessions/providers/codex.ts';
import { removeTree, tempDir, testCodexPolicy } from '../support/fixture.ts';

const scratch = tempDir('skills-map');
afterAll(() => removeTree(scratch));

describe('Claude skill names', () => {
  const at = (...parts: string[]) => path.join(...parts, 'SKILL.md');
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const project = path.join(scratch, 'proj');

  it('uses the folder name, plugin:folder for plugins, and lists what Claude does not load itself', () => {
    expect(claudeSkillName({ id: '1', description: '', name: 'vercel-composition-patterns', path: at(home, 'skills', 'composition-patterns'), scope: 'user', collection: '~/.claude/skills' }, project)).toBe('composition-patterns');
    expect(claudeSkillName({ id: '2', description: '', name: 'tdd', path: at(os.homedir(), '.agents', 'skills', 'tdd'), scope: 'user', collection: '~/.agents/skills' }, project)).toBeNull();
    expect(claudeSkillName({ id: '3', description: '', name: 'x', path: at(project, '.claude', 'skills', 'house'), scope: 'project', collection: 'p' }, project)).toBe('house');
    expect(claudeSkillName({ id: '4', description: '', name: 'x', path: at(project, '.agents', 'skills', 'house'), scope: 'project', collection: 'p' }, project)).toBeNull();
    expect(claudeSkillName({ id: '5', description: '', name: 'x', path: at(scratch, 'other', '.claude', 'skills', 'house'), scope: 'project', collection: 'p' }, project)).toBeNull();
  });

  it('takes a plugin name from its manifest when present, else the collection', () => {
    const install = path.join(scratch, 'cache', 'mkt', 'tools', '1.0.0');
    fs.mkdirSync(path.join(install, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'real-tools' }));
    expect(claudeSkillName({ id: '6', description: '', name: 'Brainstorm', path: at(install, 'skills', 'brainstorming'), scope: 'plugin', collection: 'Category' }, project)).toBe('real-tools:brainstorming');
    expect(claudeSkillName({ id: '7', description: '', name: 'x', path: at(scratch, 'nowhere', 'skills', 'plan'), scope: 'plugin', collection: 'tools' }, project)).toBe('tools:plan');
  });
});

describe('Claude session-wide allowance', () => {
  it('is the exact command for the shell, the whole tool otherwise, and not offered for a command with a wildcard', () => {
    expect(claudeSessionRule('Bash', { command: 'npm test' }, 100)).toEqual({ rule: { toolName: 'Bash', ruleContent: 'npm test' }, grant: { keys: ['Bash(npm test)'], covers: expect.stringContaining('this exact command') } });
    expect(claudeSessionRule('Bash', { command: 'rm *.log' }, 100)).toBeNull();
    expect(claudeSessionRule('mcp__fixture__echo_marker', { word: 'kiwi' }, 100)).toEqual({ rule: { toolName: 'mcp__fixture__echo_marker' }, grant: { keys: ['mcp__fixture__echo_marker'], covers: expect.stringContaining('every mcp__fixture__echo_marker call') } });
  });
});

describe('provenance windows', () => {
  it('uses turn windows when a session has them', () => {
    const s = [{ id: 'a', title: 'A', from: '2026-01-01T10:00:00Z', to: '2026-01-01T12:00:00Z', turns: [{ from: '2026-01-01T10:00:00Z', to: '2026-01-01T10:10:00Z' }, { from: '2026-01-01T11:50:00Z', to: '2026-01-01T12:00:00Z' }] }];
    expect(sessionFor('2026-01-01T10:05:00Z', s)).toEqual({ id: 'a', title: 'A' });
    expect(sessionFor('2026-01-01T11:00:00Z', s)).toBeNull();
    expect(sessionFor('2026-01-01T11:55:00Z', s)).toEqual({ id: 'a', title: 'A' });
  });
});

describe('Codex through the SDK', () => {
  it('refuses a turn whose MCP environment would otherwise land on a command line', async () => {
    const codex = createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model: null, limits: { outputChars: 100, summaryChars: 50 }, transport: 'sdk', startupTimeoutMs: 1, stopGraceMs: 1, clientName: 't' });
    const name = Object.keys(process.env).find((k) => process.env[k])!;
    const events: unknown[] = [];
    const turn = codex.runTurn({
      root: scratch, prompt: 'hi', mode: 'read-only', resume: null, signal: new AbortController().signal, emit: (e) => events.push(e),
      requestApproval: async () => ({ allow: false, reason: '' }),
      mcpServers: [{ name: 'tool', transport: 'stdio', command: 'tool', args: [], env: { [name]: 'a-different-s3cret' } }],
    });
    await expect(turn).rejects.toThrow(/command line/);
    expect(JSON.stringify(events)).not.toContain('s3cret');
  });
});
