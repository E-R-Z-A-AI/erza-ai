import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const FEATURES = path.join(ROOT, 'server/src/features');

// "<importing file> -> <imported file>" pairs that cannot go through index.ts, each with its reason.
const ALLOWED: Record<string, string> = {};

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? files(full) : /\.tsx?$/.test(e.name) ? [full] : [];
  });
}

const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join('/');

function specifiers(text: string): string[] {
  return [...text.matchAll(/(?:\bfrom|\bimport|\bimport\s*\()\s*['"](\.[^'"]+)['"]/g)].map((m) => m[1]);
}

function offenders(): string[] {
  const found: string[] = [];
  for (const file of files(FEATURES)) {
    const own = path.relative(FEATURES, file).split(path.sep)[0];
    for (const spec of specifiers(fs.readFileSync(file, 'utf8'))) {
      const target = path.resolve(path.dirname(file), spec);
      const inside = path.relative(FEATURES, target).split(path.sep);
      if (inside[0] === '..' || inside[0] === own) continue;
      if (inside.length === 2 && inside[1] === 'index.ts') continue;
      if (inside.length === 1) continue;
      const line = `${rel(file)} -> ${rel(target)}`;
      if (!(line in ALLOWED)) found.push(line);
    }
  }
  return found;
}

describe('feature boundaries', () => {
  it('features import other features only through their index.ts', () => {
    expect(offenders()).toEqual([]);
  });
});
