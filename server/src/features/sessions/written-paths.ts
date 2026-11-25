import path from 'node:path';

const key = (base: string, target: string): string => path.resolve(base, target).toLowerCase();

export class WrittenPaths {
  private readonly paths = new Set<string>();

  add(base: string, target: string): void { this.paths.add(key(base, target)); }

  has(base: string, target: string): boolean { return this.paths.has(key(base, target)); }

  hasName(name: string): boolean {
    const wanted = name.toLowerCase();
    for (const p of this.paths) if (path.basename(p) === wanted) return true;
    return false;
  }
}
