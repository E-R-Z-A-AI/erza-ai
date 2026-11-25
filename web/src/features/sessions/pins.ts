// Pins are a per-viewer convenience: storage can be blocked, and the list works the same without it.
const keyOf = (projectId: string) => `acc-pins:${projectId}`;

export function readPins(projectId: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(keyOf(projectId)) ?? '[]') as string[]); } catch { return new Set(); }
}

export function keepPins(projectId: string, pins: ReadonlySet<string>): void {
  try { localStorage.setItem(keyOf(projectId), JSON.stringify([...pins])); } catch { /* not kept */ }
}
