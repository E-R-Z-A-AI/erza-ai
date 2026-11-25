import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandDanger } from '../../server/src/features/sessions/danger.ts';
import { ownSurface } from '../../server/src/features/sessions/erza-surface.ts';
import { isProtected } from '../../server/src/features/sessions/protected.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { FLOOR_CORPUS, withPort } from '../fixtures/floor-corpus.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const config = loadConfig(isolatedEnv(tempDir('floor-corpus')));
const root = path.join(os.homedir(), 'work', 'app');
const verdict = (raw: string) => {
  const command = withPort(raw, config.port);
  const d = commandDanger(command, { maxChars: config.dangerCheckMaxChars, parseChars: config.dangerCheckParseChars, protects: (t) => isProtected(t, root, config.protectedPaths), own: ownSurface(config) });
  return d ? (d.refuse ? 'refuse' : 'flag') : 'pass';
};

describe('the floor corpus: what the danger check does with each command, by class', () => {
  it.each(FLOOR_CORPUS.map((c) => [c.cls, c.command, c.expect, c.gap ?? ''] as const))('%s: %j is %s', (_cls, command, expected) => {
    expect(verdict(command)).toBe(expected);
  });
});
