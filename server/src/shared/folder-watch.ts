import fs from 'node:fs';
import path from 'node:path';

export interface FolderWatchOptions { enabled: boolean; max: number; skip: string[] }

interface Watched { watcher: fs.FSWatcher; generation: number }

// A hint, never the only check: callers still re-read a folder after a max age, on restart, and whenever this says null.
const isFolder = (p: string) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

export class FolderWatch {
  private options: FolderWatchOptions = { enabled: false, max: 0, skip: [] };
  private skip = new Set<string>();
  private readonly roots = new Map<string, Watched>();
  // One counter for every folder, so a watcher started again never repeats a value an earlier one gave.
  private tick = 0;

  configure(options: FolderWatchOptions): void {
    this.options = options;
    this.skip = new Set(options.skip);
    if (!options.enabled) this.closeAll();
  }

  // Changes whenever something the folder walk would see changes; null when the folder is not watched (off, over the
  // limit, unsupported, or the watcher failed), so the caller cannot trust what it read before.
  generation(root: string): number | null {
    const held = this.roots.get(root);
    if (held) return held.generation;
    if (!this.options.enabled || this.roots.size >= this.options.max) return null;
    let watcher: fs.FSWatcher;
    try { watcher = fs.watch(root, { recursive: true, persistent: false }); } catch { return null; }
    const watched: Watched = { watcher, generation: ++this.tick };
    watcher.on('change', (event, name) => {
      // On Windows a deleted watched folder otherwise reports itself renamed in an endless stream.
      if (event === 'rename' && !fs.existsSync(root)) { this.forget(root); return; }
      // Windows reports a folder "changed" when the walk itself reads it (last-access time); what a folder holds changing comes as its entries' own events.
      if (event === 'change' && name !== null && isFolder(path.join(root, String(name)))) return;
      if (this.counts(name)) watched.generation = ++this.tick;
    });
    // Lost events (an overflowing buffer), a deleted or moved folder: stop trusting it; the next call starts again.
    watcher.on('error', () => this.forget(root));
    watcher.on('close', () => { if (this.roots.get(root) === watched) this.roots.delete(root); });
    this.roots.set(root, watched);
    return watched.generation;
  }

  forget(root: string): void {
    const held = this.roots.get(root);
    if (!held) return;
    this.roots.delete(root);
    try { held.watcher.close(); } catch { /* already closed */ }
  }

  keepOnly(roots: string[]): void { const kept = new Set(roots); for (const root of [...this.roots.keys()]) if (!kept.has(root)) this.forget(root); }

  closeAll(): void { for (const root of [...this.roots.keys()]) this.forget(root); }

  // A file inside a folder the walk never enters (dependencies, build output, git's own files) changes nothing it lists.
  private counts(name: string | Buffer | null): boolean {
    if (name === null) return true;
    const parts = String(name).split(/[\\/]/);
    if (parts.length === 1 && parts[0] === '') return true;
    return !parts.some((part, i) => this.skip.has(part) || part === '.git' || (i < parts.length - 1 && part.startsWith('.') && part !== '.agents'));
  }
}

export const folderWatch = new FolderWatch();
