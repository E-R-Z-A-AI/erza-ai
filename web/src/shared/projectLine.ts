const LINES = 8;

let order: string[] = [];

// Projects take colours in the order they were added, so the first eight never share one; an id not in the list
// yet (a session of a project still loading) falls back to a stable hash.
export function setProjectOrder(ids: string[]): void {
  order = ids;
}

export function lineOf(projectId: string): string {
  let index = order.indexOf(projectId);
  if (index < 0) {
    index = 0;
    for (let i = 0; i < projectId.length; i++) index = (index * 31 + projectId.charCodeAt(i)) >>> 0;
  }
  return `var(--line-${(index % LINES) + 1})`;
}
