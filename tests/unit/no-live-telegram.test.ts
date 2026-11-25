import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LIVE = ['api', 'telegram', 'org'].join('.');
const root = path.join(import.meta.dirname, '..');
// The one allowed mention: the test that the address defaults to the live API.
const allowed = (file: string, line: string) => file === 'unit/approval-channels-hardening.test.ts' && line.includes('approvalChannelsConfig({})');

describe('tests and the live Bot API', () => {
  it('no test names the live Bot API host outside the config-default test', () => {
    const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(ts|json)$/.test(f) && !f.includes('node_modules'));
    const named = files.flatMap((f) => {
      const rel = f.split(path.sep).join('/');
      return fs.readFileSync(path.join(root, f), 'utf8').split('\n').filter((line) => line.includes(LIVE) && !allowed(rel, line)).map(() => rel);
    });
    expect(named).toEqual([]);
  });
});
