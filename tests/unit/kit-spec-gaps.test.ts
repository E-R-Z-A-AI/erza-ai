import { describe, expect, it } from 'vitest';
import { specGaps } from '../../server/src/features/board/spec-gaps.ts';

const spec = (path: string, built: string | null, tasks: string[] = []) => ({ path, number: /(\d+)-/.exec(path)?.[1] ?? '', title: path, tasks, indexed: built === null ? null : { '#': '1', Built: built } });

describe('specs offered for breaking into tasks', () => {
  it('lists only numbered specs that are neither tasked nor marked built', () => {
    const gaps = specGaps([
      spec('.agents/specs/01-done.md', '✅'),
      spec('.agents/specs/02-tasked.md', '❌', ['S-001/T-001']),
      spec('.agents/specs/09-open.md', '❌ not started'),
      spec('.agents/specs/10-unlisted.md', null),
      spec('.agents/specs/sources/PRD-admin.md', null),
    ]);
    expect(gaps.map((g) => g.file)).toEqual(['.agents/specs/09-open.md', '.agents/specs/10-unlisted.md']);
  });
});
