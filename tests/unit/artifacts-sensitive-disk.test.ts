import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSensitiveOnDisk } from '../../server/src/features/artifacts/scan.ts';
import { tempDir } from '../support/fixture.ts';

describe('credential files judged by their real name', () => {
  it('refuses a link whose target is a credential file, and a plain name that is not one', () => {
    const root = tempDir('proj');
    const real = path.join(root, 'secrets');
    fs.mkdirSync(real);
    fs.writeFileSync(path.join(real, 'a.txt'), 'x');
    fs.symlinkSync(real, path.join(root, 'docs'), 'junction');
    fs.writeFileSync(path.join(root, 'plain.txt'), 'x');
    expect(isSensitiveOnDisk(root, 'docs/a.txt')).toBe(true);
    expect(isSensitiveOnDisk(root, 'plain.txt')).toBe(false);
    expect(isSensitiveOnDisk(root, 'missing.txt')).toBe(false);
    expect(isSensitiveOnDisk(root, '.env')).toBe(true);
  });
});
