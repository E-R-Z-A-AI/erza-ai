export interface FoldInput { id: string; name: string; path: string; addedAt: string; identity: string | null }
export interface Unit { main: string; parts: string[]; copies: Map<string, string[]> }

const norm = (p: string): string => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
const inside = (child: string, parent: string): boolean => child.length > parent.length && child.startsWith(`${parent}/`);

// Folds what is one codebase into one unit: a project registered inside another project's folder is a part of it, and
// a clone (same first commit or origin) is a copy of the oldest one. Neither counts as a separate project.
export function foldProjects(projects: readonly FoldInput[]): Unit[] {
  const path = new Map(projects.map((p) => [p.id, norm(p.path)]));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const older = (a: FoldInput, b: FoldInput) => a.addedAt.localeCompare(b.addedAt) || path.get(a.id)!.length - path.get(b.id)!.length || a.name.localeCompare(b.name);

  const copyOf = new Map<string, string>();
  const clones = new Map<string, FoldInput[]>();
  for (const p of projects) if (p.identity) clones.set(p.identity, [...(clones.get(p.identity) ?? []), p]);
  for (const group of clones.values()) {
    const folders = group.map((p) => path.get(p.id)!);
    if (group.length < 2 || folders.some((a) => folders.some((b) => inside(a, b)))) continue;
    const [original, ...rest] = [...group].sort(older);
    for (const c of rest) copyOf.set(c.id, original.id);
  }
  const original = (id: string): string => copyOf.get(id) ?? id;

  const parentOf = (id: string): string | null => {
    let best: FoldInput | null = null;
    for (const q of projects) if (q.id !== id && inside(path.get(id)!, path.get(q.id)!) && (!best || path.get(q.id)!.length > path.get(best.id)!.length)) best = q;
    const up = best ? original(best.id) : null;
    return up === id ? null : up;
  };
  const top = (id: string): string => { const seen = new Set([id]); let at = id; for (let up = parentOf(at); up && !seen.has(up); up = parentOf(at)) { seen.add(up); at = up; } return at; };

  const units = new Map<string, Unit>();
  for (const p of projects) {
    if (copyOf.has(p.id)) continue;
    const main = top(p.id);
    const unit: Unit = units.get(main) ?? { main, parts: [], copies: new Map() };
    if (p.id !== main) unit.parts.push(p.id);
    units.set(main, unit);
  }
  for (const [copy, orig] of copyOf) {
    const unit = units.get(top(orig));
    if (unit) unit.copies.set(orig, [...(unit.copies.get(orig) ?? []), copy]);
  }
  for (const u of units.values()) u.parts.sort((a, b) => byId.get(a)!.name.localeCompare(byId.get(b)!.name));
  return [...units.values()];
}
