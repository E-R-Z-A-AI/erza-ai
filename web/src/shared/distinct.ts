// Titles that start alike ("Dnaara MVP feedback, 14 Nov: ...") are told apart by where they differ: the shared start
// becomes an ellipsis, cut back to a word so the rest still reads. Titles with nothing in common stay whole.
export function distinctTail(title: string, others: readonly string[], min: number): string {
  let shared = 0;
  for (const o of others) {
    if (o === title) continue;
    let i = 0;
    while (i < title.length && i < o.length && title[i] === o[i]) i++;
    shared = Math.max(shared, i);
  }
  if (shared < min) return title;
  const cut = title.lastIndexOf(' ', shared);
  return `…${title.slice(cut > 0 ? cut : shared).trimStart()}`;
}
