import { describe, expect, it } from 'vitest';
import type { KitFile, KitState } from '../../contracts/api.ts';
import { explain, kitTree, OWN, viewOf } from '../../web/src/features/harness/kitFiles.ts';
import { holdingTasks, kitDoes } from '../../web/src/features/harness/kitSummary.ts';

const file = (path: string): KitFile => ({ path, bytes: 1, sha: '0'.repeat(12) });
const state = (paths: string[], scopes: number | null = 0): KitState => ({ layout: 'current', stamp: null, installedOn: null, files: paths.map(file), truncated: false, scopes, commitCheck: false, history: [] });

describe('the Kit screen', () => {
  it('explains known kit files in plain words and marks the rest as the project\'s own', () => {
    expect(explain('AGENTS.md')).toMatch(/rules/);
    expect(explain('.claude/hooks/guard-task-writes.ps1')).toMatch(/Blocks an edit/);
    expect(explain('.codex/hooks/guard-task-writes.ps1')).toMatch(/Blocks an edit/);
    expect(explain('.agents/tasks/S-001-T-005/CONTRACT.md')).toMatch(/may change/);
    expect(explain('.agents/decisions/README.md')).toMatch(/this folder/);
    expect(explain('.agents/notes-of-mine.md')).toBe(OWN);
    expect(viewOf('.agents/HARNESS.md')).toBe('markdown');
    expect(viewOf('.codex/hooks.json')).toBe('code');
  });

  it('builds a tree with folders before files', () => {
    const tree = kitTree(['AGENTS.md', '.agents/tasks/README.md', '.agents/HARNESS.md', 'CLAUDE.md'].map(file));
    expect(tree.map((n) => n.name)).toEqual(['.agents', 'AGENTS.md', 'CLAUDE.md']);
    expect(tree[0].children.map((n) => n.name)).toEqual(['tasks', 'HARNESS.md']);
    expect(tree[0].children[0].children[0]).toMatchObject({ path: '.agents/tasks/README.md', file: { path: '.agents/tasks/README.md' } });
  });

  it('claims only what the installed files do', () => {
    expect(kitDoes(state([]))).toEqual([]);
    const claudeOnly = kitDoes(state(['AGENTS.md', '.claude/settings.json', '.claude/hooks/guard-task-writes.ps1']));
    expect(claudeOnly).toHaveLength(2);
    expect(claudeOnly[1]).toBe('Stops Claude Code from changing files outside the task it is on.');
    const full = kitDoes(state(['AGENTS.md', '.claude/settings.json', '.claude/hooks/guard-task-writes.ps1', '.codex/hooks.json', '.codex/hooks/guard-task-writes.ps1', '.agents/tasks/README.md', '.agents/handoff/README.md'], 2));
    expect(full).toHaveLength(5);
    expect(full[1]).toMatch(/Claude Code and Codex/);
    expect(kitDoes(state(['AGENTS.md'], 0)).some((l) => /build and test/.test(l))).toBe(false);
  });

  it('reads a kit 2.0 install: one completion gate wired for both runtimes, no writes guard', () => {
    const kit2 = ['AGENTS.md', '.claude/harness-kit.version', '.claude/settings.json', '.claude/hooks/completion-gate.ps1', '.claude/hooks/run', '.codex/hooks.json'];
    expect(kitDoes(state(kit2))[1]).toBe('Stops Claude Code and Codex once before ending a chat that changed code with no recorded check, or changed files outside the task they are on.');
    expect(kitDoes(state(kit2.filter((p) => p !== '.codex/hooks.json')))[1]).toMatch(/^Stops Claude Code once .* the task it is on\.$/);
    // A gate script without the 2.0 stamp is not read as 2.0, and an older kit's guard still reads as before.
    expect(kitDoes(state(['AGENTS.md', '.claude/settings.json', '.claude/hooks/completion-gate.ps1']))).toHaveLength(1);
    expect(explain('.claude/hooks/completion-gate.ps1')).toMatch(/recorded check/);
    expect(explain('.agents/tasks/S-001-x/T-001-a/contract.json')).toMatch(/cannot edit it/);
  });

  it('counts a task as holding files while the kit\'s write guard does', () => {
    const t = (state: string) => ({ id: state, title: '', state, owner: '', evidence: { status: 'none' as const, when: null, recorded: null, current: null }, tokens: null, budget: null, claim: null });
    expect(holdingTasks(['draft', 'ready', 'claimed', 'active', 'review', 'blocked', 'done', 'cancelled'].map(t)).map((x) => x.state)).toEqual(['claimed', 'active', 'review', 'blocked']);
  });
});
