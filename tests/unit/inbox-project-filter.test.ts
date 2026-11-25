import { describe, expect, it } from 'vitest';
import type { InboxItem } from '../../contracts/api.ts';
import { inProject, NO_PROJECT, projectChoices } from '../../web/src/features/inbox/projectFilter.ts';

const item = (id: string, projectId: string | null, projectName: string | null = null) => ({ id, projectId, projectName }) as InboxItem;
const items = [item('a', 'p2', 'Zeta'), item('b', 'p1', 'Alpha'), item('c', null), item('d', 'p1', 'Alpha')];

describe('inbox project filter', () => {
  it('lists each project that has items, alphabetically, with No project last', () => {
    expect(projectChoices(items)).toEqual([
      { value: 'p1', label: 'Alpha', count: 2 }, { value: 'p2', label: 'Zeta', count: 1 }, { value: NO_PROJECT, label: 'No project', count: 1 },
    ]);
  });

  it('narrows to a project, to items without one, or not at all', () => {
    expect(inProject(items, 'p1').map((i) => i.id)).toEqual(['b', 'd']);
    expect(inProject(items, NO_PROJECT).map((i) => i.id)).toEqual(['c']);
    expect(inProject(items, null)).toHaveLength(4);
  });
});
