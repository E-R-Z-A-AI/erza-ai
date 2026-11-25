import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { citationsCheck, readCitations } from '../../server/src/features/evidence/citations.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'citations-'));
fs.mkdirSync(path.join(root, 'notes'));
fs.writeFileSync(path.join(root, 'notes', 'source.md'), '');
fs.writeFileSync(path.join(root, 'notes', 'report.md'), 'See [source](source.md#p2), [gone](missing.pdf), [site](https://example.com) and https://example.org.');

describe('citations in a written document', () => {
  it('checks local files relative to the document and only counts web links', () => {
    expect(readCitations(root, 'notes/report.md', fs.readFileSync(path.join(root, 'notes', 'report.md'), 'utf8'))).toEqual({ local: 2, broken: ['notes/report.md → missing.pdf'], web: 2 });
  });
  it('warns on a missing file and says what it could not check', () => {
    const check = citationsCheck(root, ['notes/report.md'], { readBytes: 10_000, shown: 5 });
    expect(check?.verdict).toBe('warn');
    expect(check?.reason).toContain('2 web links were not opened');
    expect(citationsCheck(root, [], { readBytes: 10_000, shown: 5 })).toBeNull();
  });
});
