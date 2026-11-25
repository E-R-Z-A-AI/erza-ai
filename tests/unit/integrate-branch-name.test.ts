import { describe, expect, it } from 'vitest';
import { itemBranchName, runBranchName } from '../../server/src/features/workflows/engine/run-branch.ts';
import { isCardBranch } from '../../server/src/features/board/start.ts';

describe('the run\'s branch names', () => {
  it('AC-24: the run\'s branch sits under the card prefix with the segment and eight characters of the run id; an item\'s branch beside it', () => {
    const run = runBranchName('card', 'run', '0123456789abcdef');
    expect(run).toBe('card/run-01234567');
    expect(itemBranchName(run, 'fedcba9876543210')).toBe('card/run-01234567-fedcba98');
    const config = { boardBranchPrefix: 'card' } as never;
    expect(isCardBranch(config, run) && isCardBranch(config, itemBranchName(run, 'x1234567zz'))).toBe(true);
  });
});
