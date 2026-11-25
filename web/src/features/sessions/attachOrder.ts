export interface AttachRow { path: string; at: string; mine: boolean }

// This conversation's files first, then the rest; files the harness keeps for itself come last, still there to pick.
export function recentOrder(rows: AttachRow[], quietPaths: readonly string[]): AttachRow[] {
  const quiet = (r: AttachRow) => quietPaths.some((p) => r.path.startsWith(p));
  return [...rows.filter((r) => r.mine && !quiet(r)), ...rows.filter((r) => !r.mine && !quiet(r)), ...rows.filter(quiet)];
}
