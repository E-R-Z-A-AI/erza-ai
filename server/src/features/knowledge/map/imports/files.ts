import path from 'node:path';

// The indexed files an import may name; a case-only difference still resolves, as it does on Windows and macOS.
export class FileSet {
  private readonly exact: Set<string>;
  private readonly lower = new Map<string, string>();

  constructor(paths: Iterable<string>) {
    this.exact = new Set(paths);
    for (const p of this.exact) this.lower.set(p.toLowerCase(), p);
  }

  get(candidate: string): string | null {
    const normal = path.posix.normalize(candidate).replace(/^\.\//, '');
    if (normal.startsWith('../') || normal === '..') return null;
    return this.exact.has(normal) ? normal : this.lower.get(normal.toLowerCase()) ?? null;
  }
}

export interface ImportLinks { edges: { from: string; to: string }[]; unresolved: number }
