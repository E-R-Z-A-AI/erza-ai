import { describe, expect, it } from 'vitest';
import { parseReport } from '../../server/src/features/harness/workflow.ts';
import { harnessIdentityEnv } from '../../server/src/features/sessions/identity.ts';

describe('harness identity for a session', () => {
  it('names the runtime and the session, and blanks what it does not know rather than leaving it to inheritance', () => {
    expect(harnessIdentityEnv({ id: 's1', provider: 'claude', model: null })).toEqual({ HARNESS_AGENT: 'claude', HARNESS_SESSION: 's1', HARNESS_MODEL: '', HARNESS_PARENT: '' });
  });

  it('prefers the profile, carries the effective model and names the team lead', () => {
    const env = harnessIdentityEnv({ id: 'c1', provider: 'codex', model: 'gpt-5-codex', profileId: 'codex-local', parentId: 'lead-1' });
    expect(env).toEqual({ HARNESS_AGENT: 'codex-local', HARNESS_SESSION: 'c1', HARNESS_MODEL: 'gpt-5-codex', HARNESS_PARENT: 'lead-1' });
  });

  it('carries only HARNESS_* names', () => {
    const env = harnessIdentityEnv({ id: 's3', provider: 'claude', model: 'm', profileId: 'p', parentId: 'l' });
    expect(Object.keys(env).every((k) => k.startsWith('HARNESS_'))).toBe(true);
  });
});

describe('task claims in the harness report', () => {
  const task = { id: 'S-001/T-001', title: 't', state: 'claimed', owner: 'a', evidence: { status: 'none', when: null, recorded: null, current: null }, tokens: null, budget: null };
  const report = (tasks: unknown[]) => JSON.stringify({
    repository: 'r', generated: 'now', branch: 'main', head: 'abc', kit: 'v', doctor: { passed: true, errors: [], warnings: [], checked: {} },
    tasks, handoff: [], verification: null, knowledge: { files: 1, lines: 1, unreachable: [], largest: [], maxLines: null }, hooks: [],
  });

  it('keeps the holder and whether its lease ran out', () => {
    const claim = { task: 'S-001/T-001', agent: 'codex', model: null, session: 'c1', parent: 'lead-1', user: 'u@h', worktree: '/w', claimed: '2026-11-11T10:00:00Z', expires: '2026-11-11T14:00:00Z', stale: true };
    const parsed = parseReport(report([{ ...task, claim }]));
    expect(parsed.tasks[0].claim).toEqual({ agent: 'codex', model: null, session: 'c1', parent: 'lead-1', claimed: '2026-11-11T10:00:00Z', expires: '2026-11-11T14:00:00Z', stale: true });
  });

  it('reads a report from a kit without claims as unclaimed', () => {
    expect(parseReport(report([task])).tasks[0].claim).toBeNull();
  });
});
