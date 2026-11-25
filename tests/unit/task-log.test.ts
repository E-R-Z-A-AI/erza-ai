import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { TaskLog, taskRow } from '../../server/src/features/routing/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const record = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  id: 's1', projectId: 'p1', provider: 'claude', model: 'm', mode: 'default', status: 'completed', turn: 2, updatedAt: '2026-11-14T10:00:05.000Z',
  auto: { agentId: 'claude', kind: 'change', reason: 'first ready', chosen: 'codex', overridden: true },
  events: [
    { kind: 'status', status: 'completed', seq: 1, at: '2026-11-14T09:00:00.000Z', turn: 1 },
    { kind: 'prompt', text: 'go', seq: 2, at: '2026-11-14T10:00:00.000Z', turn: 2 },
    { kind: 'approval', approvalId: 'a', tool: 'Bash', summary: 'ls', state: 'allowed', decidedBy: 'rule', seq: 3, at: '2026-11-14T10:00:01.000Z', turn: 2 },
    { kind: 'approval', approvalId: 'b', tool: 'Bash', summary: 'rm', state: 'denied', seq: 4, at: '2026-11-14T10:00:02.000Z', turn: 2 },
    { kind: 'result', ok: true, subtype: 'success', usage: { input_tokens: 10, output_tokens: 3 }, seq: 5, at: '2026-11-14T10:00:05.000Z', turn: 2 },
  ],
  ...over,
} as unknown as SessionRecord);

describe('the task log row', () => {
  it('describes only the last turn, keeps an unreported cost null, and counts approvals', () => {
    expect(taskRow(record())).toMatchObject({
      sessionId: 's1', turn: 2, runtime: 'claude', outcome: 'completed', costUsd: null, inputTokens: 10, outputTokens: 3, durationMs: 5000,
      auto: { kind: 'change', picked: 'claude', overridden: true }, approvals: { asked: 2, allowed: 1, denied: 1, byErza: 1 },
    });
  });

  it('appends one line per turn and starts a new file past the size limit', () => {
    const data = tempDir('task-log');
    const log = new TaskLog(loadConfig({ ...isolatedEnv(data), ACC_TASK_LOG_MAX_BYTES: '10' }));
    log.record(record());
    log.record(record({ id: 's2' }));
    expect(log.read().map((r) => r.sessionId)).toEqual(['s2']);
    expect(fs.existsSync(path.join(data, 'task-log.jsonl.1'))).toBe(true);
    const off = new TaskLog(loadConfig({ ...isolatedEnv(tempDir('task-log-off')), ACC_TASK_LOG: '0' }));
    off.record(record());
    expect(off.read()).toEqual([]);
  });
});
