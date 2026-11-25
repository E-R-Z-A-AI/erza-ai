import path from 'node:path';
import { expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';

it('ACC_WEB_DIST is normalised, so a path written with forward slashes still compares with the joined file paths', () => {
  const given = process.platform === 'win32' ? 'D:/app/web-dist' : '/erza/web-dist';
  expect(loadConfig({ ACC_DATA_DIR: path.resolve('data'), ACC_WEB_DIST: given }).webDist).toBe(path.resolve(given));
});
