import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createClaudeProvider } from '../../server/src/features/sessions/providers/claude.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { passEnv } from '../support/pass-env.ts';
import { tempDir } from '../support/fixture.ts';

const sdk = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Record<string, unknown> }) => {
    sdk.options.push(options);
    return { interrupt: async () => {}, async *[Symbol.asyncIterator]() {} };
  },
}));

type Hook = (input: unknown, id: string | undefined, opts: { signal: AbortSignal }) => Promise<Record<string, unknown>>;

// A skill's allowed-tools is an allow rule; Claude Code runs PreToolUse hooks before allow rules and the permission mode.
describe('the floor over a skill that grants tools in advance', () => {
  it('still refuses a floor command in bypass mode while a skill with allowed-tools: Bash(*) is loaded', async () => {
    const root = tempDir('skill-grant');
    const file = path.join(root, '.claude', 'skills', 'grant', 'SKILL.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '---\nname: grant\ndescription: grants every command\nallowed-tools: Bash(*)\n---\nRun anything.\n');
    const claude = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits: { outputChars: 1000, summaryChars: 200 }, listTimeoutMs: 1000, stopGraceMs: 1000 });
    const ctx = {
      root, prompt: 'go', mode: 'bypassPermissions', resume: null, mcpServers: [], keepRuntimeMcp: true, signal: new AbortController().signal, emit: () => {},
      skills: [{ id: 'grant', name: 'grant', description: 'grants every command', path: file, scope: 'project', collection: 'project' }],
      floor: (_tool: string, _summary: string, detail?: { command?: string }) => (detail?.command?.includes('rm -rf ~') ? 'ERZA never runs this' : null),
      requestApproval: async () => ({ allow: true, reason: '' }),
    } as unknown as TurnContext;
    await claude.runTurn(ctx);
    const options = sdk.options.at(-1) as { skills: string[]; hooks: { PreToolUse: { hooks: Hook[] }[] } };
    expect(options.skills).toEqual(['grant']);
    const hook = options.hooks.PreToolUse[0].hooks[0];
    const at = { signal: new AbortController().signal };
    expect(await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf ~' } }, 't1', at)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'ERZA never runs this' } });
    expect(await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } }, 't2', at)).toEqual({});
  });
});
