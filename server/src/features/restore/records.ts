import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RestorePoint, RestoreSkip } from '../../../../contracts/api.ts';

export interface StoredPoint extends Omit<RestorePoint, 'changedSince'> { projectId: string; tree: string }
interface Held { points: StoredPoint[]; skipped: Record<string, RestoreSkip>; sinceGc: number }

// Kept inside the store folder, so a backup that leaves the store out leaves out the list of what it held too.
export class RestoreRecords {
  private readonly file: string;
  private held: Held;

  constructor(dir: string) {
    this.file = path.join(dir, 'points.json');
    let raw: Partial<Held> = {};
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Held>; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') try { fs.renameSync(this.file, `${this.file}.unreadable-${Date.now()}`); } catch { /* left as it is */ }
    }
    this.held = { points: Array.isArray(raw.points) ? raw.points.filter((p) => typeof p?.id === 'string' && typeof p.projectId === 'string') : [], skipped: raw.skipped ?? {}, sinceGc: raw.sinceGc ?? 0 };
  }

  // Oldest first.
  of(projectId: string): StoredPoint[] { return this.held.points.filter((p) => p.projectId === projectId); }
  all(): StoredPoint[] { return [...this.held.points]; }
  get(projectId: string, id: string): StoredPoint | undefined { return this.held.points.find((p) => p.projectId === projectId && p.id === id); }
  skipped(projectId: string): RestoreSkip | null { return this.held.skipped[projectId] ?? null; }
  get sinceGc(): number { return this.held.sinceGc; }

  add(point: StoredPoint): void { this.held.points.push(point); this.held.sinceGc++; delete this.held.skipped[point.projectId]; this.save(); }
  update(point: StoredPoint): void { this.held.points = this.held.points.map((p) => (p.projectId === point.projectId && p.id === point.id ? point : p)); delete this.held.skipped[point.projectId]; this.save(); }
  skip(projectId: string, skip: RestoreSkip): void { this.held.skipped[projectId] = skip; this.save(); }
  drop(points: StoredPoint[]): void { this.held.points = this.held.points.filter((p) => !points.includes(p)); this.save(); }
  forget(projectId: string): void { this.held.points = this.held.points.filter((p) => p.projectId !== projectId); delete this.held.skipped[projectId]; this.save(); }
  collected(): void { this.held.sinceGc = 0; this.save(); }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.held, null, 2));
    fs.renameSync(temp, this.file);
  }
}
