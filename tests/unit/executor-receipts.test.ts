import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ActionRequest, ExecutorReceipt } from '../../server/src/features/executor/contract.ts';
import { ExecutorReceipts, summarize } from '../../server/src/features/executor/receipts.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const config = loadConfig(isolatedEnv(tempDir('executor-receipts')));
const req: ActionRequest = { actionId: '11111111-1111-4111-8111-111111111111', sessionId: '22222222-2222-4222-8222-222222222222', projectId: 'p', cwd: '/w', kind: 'command', command: 'echo hi' };
const receipt = (over: Partial<ExecutorReceipt> = {}): ExecutorReceipt => ({ actionId: req.actionId, sessionId: req.sessionId, kind: 'command', decision: 'allow-in-sandbox', reasons: [], exitCode: 0, stdout: 'hi', stderr: '', filesChanged: [], filesChangedTotal: 0, startedAt: 'a', endedAt: 'b', ...over });

describe('receipts', () => {
  it('writes the request and the receipt to the audit log under one action id, and the receipt to the session file, secrets redacted', () => {
    const rows: AuditNote[] = [];
    const receipts = new ExecutorReceipts(config, (n) => rows.push(n));
    receipts.requested(req);
    receipts.record(req, receipt({ stdout: 'password = hunter2hunter2' }));
    expect(rows.map((r) => r.area)).toEqual(['executor', 'executor']);
    expect(rows.every((r) => r.detail?.includes(req.actionId))).toBe(true);
    const lines = fs.readFileSync(path.join(config.executorDir, `${req.sessionId}.jsonl`), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const kept = JSON.parse(lines[0]) as ExecutorReceipt;
    expect(kept.actionId).toBe(req.actionId);
    expect(kept.stdout).not.toContain('hunter2hunter2');
  });

  it('records a refusal as a receipt with its reasons and no exit code', () => {
    const rows: AuditNote[] = [];
    new ExecutorReceipts(config, (n) => rows.push(n)).record(req, receipt({ decision: 'deny', reasons: ['never'], exitCode: null, stdout: '' }));
    expect(rows.at(-1)).toMatchObject({ outcome: 'deny', action: 'executor command refused' });
  });

  it('does not write outside its folder for an odd session id', () => {
    const rows: AuditNote[] = [];
    new ExecutorReceipts(config, (n) => rows.push(n)).record({ ...req, sessionId: '../../evil' }, receipt());
    expect(rows.some((r) => r.action === 'executor receipt not saved')).toBe(true);
  });

  it('summarises a refusal and a run for the agent', () => {
    expect(summarize(receipt({ decision: 'deny', reasons: ['no'], exitCode: null }), 100, 20)).toMatch(/did not run this \(deny\): no/);
    expect(summarize(receipt({ stdout: 'x'.repeat(50) }), 10, 20)).toMatch(/Cut at ERZA/);
  });
});
