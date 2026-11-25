import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const dir = path.join(ROOT, 'server/src/features/board');

function files(d: string): string[] {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []));
}

const QUOTED = new RegExp(String.raw`'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|` + '`(?:[^`\\\\]|\\\\.)*`', 'g');
const NUMBER = /(?<![\w$.])\d+(?:\.\d+)?(?![\w])/g;

describe('the board holds no limit as a literal (AC-10)', () => {
  it('has no number above 1 in code under features/board, apart from HTTP statuses and a radix', () => {
    const offenders = files(dir).filter((f) => !f.endsWith('migrations.ts')).flatMap((file) => fs.readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(QUOTED, "''").replace(/ \/ 2\b/g, '').replace(/,\s*\d{3}(?:,\s*'')?\)/g, ')').replace(/, 10\)/g, ')');
      const risky = (code.match(NUMBER) ?? []).filter((n) => Number(n) > 1);
      return risky.length ? [`${path.relative(ROOT, file)}:${i + 1}: ${line.trim()}`] : [];
    }));
    expect(offenders).toEqual([]);
  });

  it('reads every limit of the settings from boardConfig', () => {
    const cfg = fs.readFileSync(path.join(ROOT, 'server/src/shared/config/board.ts'), 'utf8');
    for (const key of ['ACC_BOARD_CARD_LIMIT', 'ACC_BOARD_TITLE_CHARS', 'ACC_BOARD_DESCRIPTION_CHARS', 'ACC_BOARD_COMMENT_CHARS', 'ACC_BOARD_CRITERION_CHARS', 'ACC_BOARD_CRITERIA_MAX', 'ACC_BOARD_LABELS_MAX', 'ACC_BOARD_BLOCKERS_MAX', 'ACC_BOARD_LINKS_MAX', 'ACC_BOARD_PAGE', 'ACC_BOARD_ACTIVITY_PAGE']) expect(cfg).toContain(key);
  });
});
