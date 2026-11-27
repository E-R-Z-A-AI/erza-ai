import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AuditRow } from '../../contracts/api.ts';
import { AuditLog, rowHash, verifyChain } from '../../server/src/features/audit/log.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';

const configFor = (env: Record<string, string> = {}) => loadConfig({ ACC_DATA_DIR: tempDir('audit'), ...env });
const note = (n: number, extra: Partial<AuditNote> = {}): AuditNote => ({ actor: 'person', area: 'projects', action: `action ${n}`, detail: `detail ${n}`, outcome: 'ok', ...extra });
const lines = (file: string) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
const rows = (file: string) => lines(file).map((l) => JSON.parse(l) as AuditRow);
const writeRows = (file: string, list: (AuditRow | string)[]) => fs.writeFileSync(file, list.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
const filled = (count: number, env: Record<string, string> = {}) => {
  const config = configFor(env);
  const log = new AuditLog(config);
  for (let n = 1; n <= count; n++) log.record(note(n));
  return { config, log, file: config.auditFile };
};

describe('the audit chain', () => {
  it('is intact from genesis, and keeps counting across a restart', () => {
    const { config, log, file } = filled(3);
    expect(log.snapshot().chain).toEqual({ ok: true, rows: 3, firstBrokenSeq: null, problem: null, anchored: 'genesis' });
    const again = new AuditLog(config);
    again.record(note(4));
    const kept = rows(file);
    expect(kept.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
    expect(kept[3].prevHash).toBe(kept[2].hash);
    expect(again.snapshot().chain).toMatchObject({ ok: true, rows: 4, anchored: 'genesis' });
  });

  it('stays verifiable across rotation, and after older rows were rolled away for good', () => {
    const { config, log, file } = filled(1, { ACC_AUDIT_ROTATE_BYTES: '700' });
    for (let n = 2; n <= 12; n++) log.record(note(n));
    expect(fs.existsSync(`${file}.1`)).toBe(true);
    const chain = log.snapshot().chain;
    expect(chain).toMatchObject({ ok: true, firstBrokenSeq: null, anchored: 'rotated' });
    const all = [...rows(`${file}.1`), ...rows(file)];
    expect(all.at(-1)!.seq).toBe(12);
    expect(all[0].seq).toBeGreaterThan(1);
    // A restart reads both files and continues the same chain.
    const again = new AuditLog(config);
    again.record(note(13));
    expect(again.snapshot().chain.ok).toBe(true);
    expect(rows(file).at(-1)).toMatchObject({ seq: 13, prevHash: all.at(-1)!.hash });
  });

  it('names the first broken entry when a row is edited, deleted or reordered', () => {
    const { log, file } = filled(5);
    const original = rows(file);
    const check = (list: (AuditRow | string)[]) => { writeRows(file, list); return log.snapshot().chain; };

    const edited = original.map((r) => (r.seq === 3 ? { ...r, detail: 'nothing happened' } : r));
    expect(check(edited)).toMatchObject({ ok: false, firstBrokenSeq: 3, problem: expect.stringMatching(/changed after it was written/) });

    // Rehashed so the row looks whole: the next row no longer follows it.
    const rehashed = original.map((r) => {
      if (r.seq !== 3) return r;
      const { hash: _h, ...body } = { ...r, outcome: 'denied' };
      return { ...body, hash: rowHash(body) };
    });
    expect(check(rehashed)).toMatchObject({ ok: false, firstBrokenSeq: 4, problem: expect.stringMatching(/does not follow/) });

    expect(check(original.filter((r) => r.seq !== 2))).toMatchObject({ ok: false, firstBrokenSeq: 2, problem: expect.stringMatching(/missing or out of order/) });
    expect(check(original.filter((r) => r.seq !== 1))).toMatchObject({ ok: false, firstBrokenSeq: 2 });
    expect(check([original[0], original[2], original[1], original[3], original[4]])).toMatchObject({ ok: false, firstBrokenSeq: 2 });
    expect(check([...original.slice(0, 2), 'not a row', ...original.slice(2)])).toMatchObject({ ok: false, firstBrokenSeq: 3, problem: expect.stringMatching(/not a readable entry/) });
    expect(check(original)).toMatchObject({ ok: true });
  });

  it('repairs a line cut off by a crash on open, names it as damaged, and still verifies', () => {
    const { config, file } = filled(3);
    const whole = fs.readFileSync(file, 'utf8');
    const next = JSON.stringify({ seq: 4, at: new Date().toISOString(), actor: 'app', area: 'sessions', action: 'session started' });
    fs.writeFileSync(file, whole + next.slice(0, 40));

    const reopened = new AuditLog(config);
    const kept = lines(file);
    expect(kept).toHaveLength(5);
    expect(kept[3]).toBe(next.slice(0, 40));
    const repair = JSON.parse(kept[4]) as AuditRow;
    expect(repair).toMatchObject({ seq: 4, actor: 'app', area: 'audit', action: 'damaged tail', outcome: 'repaired', prevHash: (JSON.parse(kept[2]) as AuditRow).hash });
    reopened.record(note(5));
    const chain = reopened.snapshot().chain;
    expect(chain).toMatchObject({ ok: true, firstBrokenSeq: null, problem: expect.stringMatching(/set aside before entry 4/) });
    // Opening again finds nothing new to repair.
    new AuditLog(config);
    expect(lines(file)).toHaveLength(6);
  });

  it('hides secrets in the detail, flattens it, and cuts it to the configured length', () => {
    const { log, file } = filled(0, { ACC_AUDIT_DETAIL_CHARS: '60' });
    const key = `sk-ant-${'a'.repeat(30)}`;
    log.record(note(1, { detail: `used ${key}\n\tand password=hunter2222 for postgres://bob:pa55word@db/x` }));
    log.record(note(2, { detail: 'x'.repeat(200) }));
    const [secret, long] = rows(file);
    expect(secret.detail).not.toContain(key);
    expect(secret.detail).not.toContain('hunter2222');
    expect(secret.detail).not.toContain('pa55word');
    expect(secret.detail).not.toMatch(/\s{2,}|\n|\t/);
    expect(long.detail).toHaveLength(60);
    expect(long.detail.endsWith('…')).toBe(true);
    // A secret straddling the cut is hidden before the cut, so no part of it survives.
    log.record(note(3, { detail: `${'y'.repeat(40)} ${key}` }));
    expect(rows(file)[2].detail).not.toMatch(/sk-ant-a/);
    expect(log.snapshot().chain.ok).toBe(true);
  });

  it('never throws when the log cannot be written', () => {
    const config = configFor();
    const log = new AuditLog(config);
    fs.mkdirSync(config.auditFile);
    expect(() => log.record(note(1))).not.toThrow();
  });
});

describe('the head beside the log', () => {
  it('is replaced whole, so a failed write keeps the last good head and leaves no temp file', () => {
    const { config, log } = filled(2);
    const head = JSON.parse(fs.readFileSync(`${config.auditFile}.head`, 'utf8'));
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('locked'); });
    log.record(note(3));
    spy.mockRestore();
    expect(JSON.parse(fs.readFileSync(`${config.auditFile}.head`, 'utf8'))).toEqual(head);
    expect(fs.readdirSync(path.dirname(config.auditFile)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('keeps rotating by size without asking the disk each time', () => {
    const { config, log } = filled(1, { ACC_AUDIT_ROTATE_BYTES: '600' });
    const stat = vi.spyOn(fs, 'statSync');
    for (let n = 2; n <= 6; n++) log.record(note(n));
    const sized = stat.mock.calls.filter(([p]) => String(p) === config.auditFile);
    stat.mockRestore();
    expect(fs.existsSync(`${config.auditFile}.1`)).toBe(true);
    expect(log.chain().ok).toBe(true);
    expect(sized.length).toBeLessThanOrEqual(5 * 2);
  });
});

describe('verifyChain on its own', () => {
  it('treats an empty log as empty and a rotated start as trusted only when rotated', () => {
    expect(verifyChain([], false)).toMatchObject({ ok: true, anchored: 'empty', rows: 0 });
    const { file } = filled(3);
    const tail = rows(file).slice(1);
    expect(verifyChain(tail, true)).toMatchObject({ ok: true, anchored: 'rotated' });
    expect(verifyChain(tail, false)).toMatchObject({ ok: false, firstBrokenSeq: 2 });
  });
});

describe('the audit query', () => {
  it('filters by area and project, lists newest first, and caps the limit', () => {
    const { log } = filled(0, { ACC_AUDIT_LIST_LIMIT: '4' });
    for (let n = 1; n <= 6; n++) log.record(note(n, { area: n % 2 ? 'mcp' : 'sessions', ...(n <= 2 ? { projectId: 'p1' } : {}) }));
    expect(log.snapshot().rows.map((r) => r.seq)).toEqual([6, 5, 4, 3]);
    expect(log.snapshot({ limit: 2 }).rows.map((r) => r.seq)).toEqual([6, 5]);
    expect(log.snapshot({ limit: 99 }).rows).toHaveLength(4);
    expect(log.snapshot({ limit: -1 }).rows).toHaveLength(4);
    expect(log.snapshot({ area: 'mcp' }).rows.map((r) => r.seq)).toEqual([5, 3, 1]);
    expect(log.snapshot({ projectId: 'p1' }).rows.map((r) => r.seq)).toEqual([2, 1]);
    expect(log.snapshot({ projectId: 'p1', area: 'sessions' }).rows.map((r) => r.seq)).toEqual([2]);
    expect(log.snapshot().rows[0].hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('removing entries from the end of the log', () => {
  it('shows while the app runs, and stays recorded after a restart', () => {
    const { config, log } = filled(4);
    const file = config.auditFile;
    writeRows(file, rows(file).slice(0, 3));
    const live = log.snapshot().chain;
    expect(live.ok).toBe(false);
    expect(live.problem).toMatch(/ends at entry 3, but entry 4 had been written/);

    const reopened = new AuditLog(config);
    const after = reopened.snapshot();
    expect(after.chain.ok).toBe(false);
    expect(after.rows[0]).toMatchObject({ area: 'audit', action: 'entries removed', outcome: 'detected' });
    reopened.record(note(9));
    expect(reopened.snapshot().chain.ok).toBe(false);
  });

  it('notices a rewritten tail that recomputed the hashes', () => {
    const { config, log } = filled(2);
    const file = config.auditFile;
    const [first, second] = rows(file);
    const forged = { ...second, detail: 'forged', hash: '' };
    forged.hash = rowHash(forged);
    writeRows(file, [first, forged]);
    expect(log.snapshot().chain.ok).toBe(false);
  });

  it('is a fresh start only when the log and its head are both gone', () => {
    const { config, log } = filled(2);
    fs.rmSync(config.auditFile);
    expect(log.snapshot().chain.ok).toBe(false);
    fs.rmSync(`${config.auditFile}.head`);
    expect(new AuditLog(config).snapshot().chain.ok).toBe(true);
  });
});

describe('the audit chain, checked incrementally', () => {
  it('moves on with its own writes and still catches a change made outside ERZA', () => {
    const { config, log, file } = filled(2);
    expect(log.chain()).toMatchObject({ ok: true, rows: 2 });
    log.record(note(3));
    log.record(note(4));
    expect(log.chain()).toEqual(verifyChain(rows(file), false, JSON.parse(fs.readFileSync(`${config.auditFile}.head`, 'utf8'))));
    expect(log.chain()).toMatchObject({ ok: true, rows: 4 });
    const kept = rows(file);
    kept[1] = { ...kept[1], detail: 'changed by hand' };
    writeRows(file, kept);
    expect(log.chain()).toMatchObject({ ok: false, firstBrokenSeq: 2 });
  });
});
