import { afterAll } from 'vitest';
import { createdTempDirs, removeTree } from './fixture.ts';

afterAll(() => {
  for (const dir of createdTempDirs.splice(0)) {
    try { removeTree(dir); } catch { /* a handle still open must not fail the run */ }
  }
});
