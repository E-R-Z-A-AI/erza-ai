import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const workflows = path.dirname(here);
const shared = path.resolve(workflows, '..', '..', 'shared');
const ENTRY = 'standalone/main.ts';
const SHARED_DIR = '_shared';
const IMPORT = /^((?:import|export)\s+(?!type\b)[^;'"]*?from\s+|import\s+)'(\.[^']+)'/gm;

// Pure files of shared/ that import only node built-ins and each other, so they can travel in a bundle.
const SHARED_FILES = new Set(['redact.ts', 'process-lock.ts', 'untrusted.ts', 'scan.ts', 'place.ts', 'personal-labels.ts', 'telegram-api.ts', 'telegram-poller.ts']);
// No import reaches these, so the bundle lists them by name.
const STATIC_DIRS = ['standalone/widget'];

export interface RunnerFile { from: string; to: string; text: string }

const posix = (p: string) => p.split(path.sep).join('/');

// The exported runner is every file main.ts reaches, so a new engine file can never be left out of the bundle.
// Each must sit inside the workflows feature or be one of the pure shared files: the bundle runs where ERZA is not installed.
export function runnerFiles(): RunnerFile[] {
  const seen = new Map<string, RunnerFile>();
  const bundlePathOf = (abs: string, importer: string): string => {
    const inside = path.relative(workflows, abs);
    if (!inside.startsWith('..')) return posix(inside);
    const name = path.relative(shared, abs);
    if (!name.startsWith('..') && !name.includes(path.sep) && SHARED_FILES.has(name)) return `${SHARED_DIR}/${name}`;
    throw new Error(`The exported runner reaches outside the workflows feature: ${importer} imports ${posix(path.relative(path.dirname(workflows), abs))}.`);
  };
  const visit = (abs: string, bundle: string) => {
    if (seen.has(bundle)) return;
    const original = fs.readFileSync(abs, 'utf8');
    const entry: RunnerFile = { from: abs, to: bundle, text: original };
    seen.set(bundle, entry);
    entry.text = original.replace(IMPORT, (whole, head: string, spec: string) => {
      const target = path.resolve(path.dirname(abs), spec);
      const targetBundle = bundlePathOf(target, bundle);
      visit(target, targetBundle);
      if (!targetBundle.startsWith(`${SHARED_DIR}/`) && !bundle.startsWith(`${SHARED_DIR}/`)) return whole;
      const rel = posix(path.relative(path.posix.dirname(bundle), targetBundle));
      return `${head}'${rel.startsWith('.') ? rel : `./${rel}`}'`;
    });
  };
  visit(path.join(workflows, ENTRY), ENTRY);
  for (const dir of STATIC_DIRS) {
    const base = path.join(workflows, dir);
    if (!fs.existsSync(base)) continue;
    for (const f of fs.readdirSync(base, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
      const abs = path.join(f.parentPath, f.name);
      const bundle = posix(path.relative(workflows, abs));
      if (!seen.has(bundle)) seen.set(bundle, { from: abs, to: bundle, text: fs.readFileSync(abs, 'utf8') });
    }
  }
  return [...seen.values()].sort((a, b) => a.to.localeCompare(b.to));
}

export const runnerSources = (): string[] => runnerFiles().map((f) => f.to);
