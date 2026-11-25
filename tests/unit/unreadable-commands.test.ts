import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { ApprovalCoordinator, type TurnGate } from '../../server/src/features/sessions/approval-coordinator.ts';
import type { CommandRules } from '../../server/src/features/sessions/command-rules.ts';
import type { Live } from '../../server/src/features/sessions/live.ts';
import { WrittenPaths } from '../../server/src/features/sessions/written-paths.ts';
import type { DataGuard } from '../../server/src/features/data-guard/index.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const OPAQUE = "python -c \"import os; os.system('rm -rf /tmp/x')\"";

function setup(runUnreadable: boolean, dangerous: boolean) {
  const config = loadConfig({ ...isolatedEnv(tempDir('unreadable')), ACC_GUARD_BREAKER_REFUSALS: '0' });
  const audits: AuditNote[] = [];
  const live = {
    record: { id: 's1', projectId: 'p1', root: tempDir('unreadable-root'), status: 'running', events: [], turn: 1, dangerous } as unknown as SessionRecord,
    abort: new AbortController(), approvals: new Map(), listeners: new Set(), grants: new Set(), written: new WrittenPaths(),
    guard: { screen: () => null } as unknown as DataGuard,
  } as Live;
  const rules = { match: () => null, used: () => {}, offer: () => null } as unknown as CommandRules;
  const coordinator = new ApprovalCoordinator({ config, audit: (e) => audits.push(e), policy: () => undefined, trusted: () => false, runUnreadable: () => runUnreadable, rules, emit: () => {}, asks: () => false, breaker: () => {} });
  const gate: TurnGate = { unattended: false, servers: [], signal: new AbortController().signal, open: () => true, runtime: { name: 'Test', approvals: true }, policy: { deniedTiers: [], dataGuard: { on: true, mode: 'block' } } };
  return { coordinator, live, gate, audits };
}

describe('a command ERZA cannot read', () => {
  it('is always refused in an unattended run, even when the project lets bypass mode run it', () => {
    for (const dangerous of [false, true]) {
      const { coordinator, live, gate } = setup(true, dangerous);
      expect(coordinator.floor(live, { ...gate, unattended: true })('Bash', OPAQUE, { command: OPAQUE })).toMatch(/cannot read this command/);
    }
  });

  it('is refused in bypass mode by default, with a way to rewrite it', () => {
    const { coordinator, live, gate } = setup(false, true);
    expect(coordinator.floor(live, gate)('Bash', OPAQUE, { command: OPAQUE })).toMatch(/put the code in a file in the project and run that file, or split it into plain commands/i);
  });

  it('runs in bypass mode when the project allows it, and the Activity log keeps its sha256, not its text', () => {
    const { coordinator, live, gate, audits } = setup(true, true);
    expect(coordinator.floor(live, gate)('Bash', OPAQUE, { command: OPAQUE })).toBeNull();
    const row = audits.find((a) => a.action === 'unreadable command ran');
    expect(row?.detail).toContain(createHash('sha256').update(OPAQUE).digest('hex'));
    expect(row?.detail).not.toContain('os.system');
  });
});
