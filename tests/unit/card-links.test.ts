import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentLinks } from '../../server/src/features/knowledge/cards/links.ts';

describe('links a project document points at', () => {
  it('keeps local files, flags the missing ones, skips web links and paths outside the project', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'card-links-'));
    fs.mkdirSync(path.join(root, 'docs'));
    fs.writeFileSync(path.join(root, 'docs', 'setup.md'), '');
    const md = '[setup](./docs/setup.md#run) [gone](docs/old.md) [web](https://example.com) [up](../secret.md) [anchor](#top) [again](docs/setup.md)';
    expect(documentLinks(root, 'README.md', md, 10)).toEqual([
      { kind: 'reference', from: 'README.md', target: 'docs/setup.md', broken: false },
      { kind: 'reference', from: 'README.md', target: 'docs/old.md', broken: true },
    ]);
  });
});
