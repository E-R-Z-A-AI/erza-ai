import { describe, expect, it } from 'vitest';
import { withSources } from '../../web/src/shared/draft.ts';

describe('files attached to a message', () => {
  const head = 'Sources to read (open these files yourself; nothing is pasted here):';

  it('leaves a message without files as it is', () => {
    expect(withSources('  Hello  ', [])).toBe('  Hello  ');
  });

  it('lists the files under the message, with a passage where one is known', () => {
    expect(withSources('Compare these\n\n', [{ path: 'README.md' }, { path: 'docs/plan.md', location: 'page 2' }]))
      .toBe(`Compare these\n\n${head}\n- README.md\n- docs/plan.md (page 2)\n`);
  });

  it('sends the list alone when nothing was typed', () => {
    expect(withSources('', [{ path: 'a.txt' }])).toBe(`${head}\n- a.txt\n`);
  });
});
