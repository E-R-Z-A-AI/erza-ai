import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { approvalCheck } from '../../server/src/features/evidence/approval.ts';
import { coverageCheck } from '../../server/src/features/evidence/coverage.ts';
import { dataOutputsCheck } from '../../server/src/features/evidence/data-outputs.ts';
import { appearsIn, claimedFigures, numbersCheck, traceNumbers } from '../../server/src/features/evidence/numbers.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adapters-'));
fs.writeFileSync(path.join(root, 'source.md'), 'Revenue grew 12.5% to 1,200 USD. Latency is 340 ms.');
fs.writeFileSync(path.join(root, 'paper.pdf'), '%PDF');
fs.writeFileSync(path.join(root, 'report.md'), [
  'Growth was 12.5% ([source](source.md)).',
  'Revenue reached $1200 ([source](source.md#p1)).',
  'Latency was 999 ms ([source](source.md)).',
  'Margin is 30% ([paper](paper.pdf)).',
  'We ran 3 tests ([source](source.md)).',
].join('\n'));
const limits = { readBytes: 10_000, textExtensions: ['.md', '.csv'] };

describe('numbers traced to their source', () => {
  it('keeps only figures with a unit, percent or currency sign', () => {
    expect(claimedFigures('Up 12.5% to $1,200 in 3 days, 7 items ([a](a.md))').map((f) => f.shown)).toEqual(['12.5%', '$1,200', '3 days']);
  });
  it('matches the figure whole, ignoring thousands separators', () => {
    expect(appearsIn('total 1,200 USD', '1200')).toBe(true);
    expect(appearsIn('total 11200 USD', '1200')).toBe(false);
  });
  it('counts found, not found and not checked, and never passes an unread source', () => {
    const tally = traceNumbers(root, ['report.md'], limits);
    expect(tally).toEqual({ found: 2, missing: ['report.md: 999 ms'], unread: 1 });
    expect(numbersCheck(tally, 5)?.verdict).toBe('warn');
    expect(numbersCheck({ found: 0, missing: [], unread: 2 }, 5)?.reason).toContain('not checked');
    expect(numbersCheck({ found: 0, missing: [], unread: 0 }, 5)).toBeNull();
  });
});

describe('data outputs', () => {
  const run = (command: string) => ({ command, state: 'done' as const });
  const opts = { extensions: ['.csv', '.json'], general: true, shown: 5 };
  it('pairs an output with the script that named it and asks for a re-run', () => {
    const { check } = dataOutputsCheck(['out/result.csv'], [run('python analyze.py --out out/result.csv')], opts);
    expect(check?.verdict).toBe('warn');
    expect(check?.reason).toContain('Re-run to verify');
    expect(check?.reason).toContain('analyze.py');
  });
  it('says the numbers came from the agent text when no script ran', () => {
    expect(dataOutputsCheck(['a.csv'], [run('ls')], opts).check?.reason).toContain('unverified');
  });
  it('stays quiet in a software project when no script names the file', () => {
    expect(dataOutputsCheck(['package.json'], [], { ...opts, general: false }).check).toBeNull();
  });
});

describe('approval and coverage', () => {
  const ended = '2026-01-01T00:00:00Z';
  it('stays warn until approved and says when it lapsed', () => {
    expect(approvalCheck({ at: null }, ended, 14, new Date('2026-01-05T00:00:00Z')).reason).toContain('Waiting');
    expect(approvalCheck({ at: null }, ended, 14, new Date('2026-02-01T00:00:00Z')).reason).toContain('counts as not approved');
    expect(approvalCheck({ at: '2026-01-02T10:00:00Z' }, ended, 14, new Date()).verdict).toBe('pass');
  });
  it('lists what was and was not checked', () => {
    const line = coverageCheck({ citations: { local: 4, broken: [], web: 2 }, numbers: { found: 2, missing: [], unread: 1 }, dataOutputs: 1, approvalPending: true });
    expect(line?.reason).toContain('4 file citations looked up');
    expect(line?.reason).toContain('2 web links not opened');
    expect(line?.reason).toContain('1 figures whose source was not read');
    expect(coverageCheck({ citations: { local: 0, broken: [], web: 0 }, numbers: { found: 0, missing: [], unread: 0 }, dataOutputs: 0, approvalPending: false })).toBeNull();
  });
});
