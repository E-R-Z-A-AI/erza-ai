import { describe, expect, it } from 'vitest';
import { boardConfig } from '../../server/src/shared/config/board.ts';
import { branchName, isCardBranch, writesOverlap } from '../../server/src/features/board/start.ts';

const config = boardConfig({});

describe('card branch names', () => {
  it('sit under the configured prefix with the card label and a short slug of the title', () => {
    expect(branchName(config, 'ORDE-2', 'Fix the login page!')).toBe('card/ORDE-2-fix-the-login-page');
    expect(branchName({ ...config, boardBranchPrefix: 'work', boardBranchSlugChars: 8 }, 'ORDE-2', 'Fix the login page')).toBe('work/ORDE-2-fix-the');
    expect(branchName(config, 'ORDE-3', 'مهمة')).toBe('card/ORDE-3');
  });

  it('are recognised by the prefix and a usable ref name', () => {
    expect(isCardBranch(config, 'card/ORDE-2-x')).toBe(true);
    expect(isCardBranch(config, 'main')).toBe(false);
    expect(isCardBranch(config, null)).toBe(false);
    for (const bad of ['card/a..b', 'card/a b', 'card/a\nb', 'card//a', 'card/a.lock', 'card/a/']) expect(isCardBranch(config, bad)).toBe(false);
  });
});

describe('kit writes overlapping', () => {
  it('compares folders on path boundaries', () => {
    expect(writesOverlap(['src/api/**'], ['src/api/users.ts'])).toBe(true);
    expect(writesOverlap(['src/api/**'], ['src/app/**'])).toBe(false);
    expect(writesOverlap(['src/api/**'], ['src/api-docs/**'])).toBe(false);
    expect(writesOverlap(['**'], ['docs/a.md'])).toBe(true);
    expect(writesOverlap(['src\\api\\*.ts'], ['src/api/a.ts'])).toBe(true);
    expect(writesOverlap([], ['src/**'])).toBe(false);
  });
});
