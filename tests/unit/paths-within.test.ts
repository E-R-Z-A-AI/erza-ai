import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { isWithin, resolveInside } from '../../server/src/shared/paths.ts';

const root = path.join(os.tmpdir(), 'within-root');
const slashed = root.split(path.sep).join('/');

it('a forward-slash root still contains its own files', () => {
  expect(isWithin(slashed, path.join(root, 'assets', 'app.js'))).toBe(true);
  expect(isWithin(root, `${slashed}/assets/app.js`)).toBe(true);
  expect(isWithin(slashed, root)).toBe(true);
});

it('containment stays strict for neighbours, parents and dot-dot', () => {
  expect(isWithin(slashed, `${root}-other${path.sep}x`)).toBe(false);
  expect(isWithin(slashed, path.dirname(root))).toBe(false);
  expect(isWithin(root, `${slashed}/../outside.txt`)).toBe(false);
  expect(isWithin(root, `${root}${path.sep}..${path.sep}within-root-x`)).toBe(false);
});

it('resolveInside serves a file under a forward-slash root and refuses an escape', () => {
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  try {
    expect(resolveInside(slashed, 'assets/app.js')).toBe(path.join(root, 'assets', 'app.js'));
    expect(() => resolveInside(slashed, '../secret.txt')).toThrow();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
