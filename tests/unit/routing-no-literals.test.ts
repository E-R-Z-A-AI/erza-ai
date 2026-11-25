import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../server/src/features/routing');
const FOLDERS = ['decide', 'executors', 'policy'];
const FORBIDDEN = [/['"`](claude|codex|gemini|grok|agy|acp)['"`]/, /['"`](claude|gpt|gemini|grok)-[\w.-]+['"`]/, /['"`](light|standard|strong|frontier)['"`]/, /\$\d/];

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

describe('routing code holds no model, runtime, tier or price literal', () => {
  const list = [...FOLDERS.flatMap((f) => files(path.join(ROOT, f))), path.join(ROOT, 'router.ts')];
  it.each(list.map((f) => [path.relative(ROOT, f), f]))('%s', (_n, file) => {
    const text = fs.readFileSync(file as string, 'utf8');
    for (const re of FORBIDDEN) expect(re.exec(text)?.[0] ?? null).toBeNull();
  });
});
