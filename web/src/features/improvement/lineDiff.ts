export interface DiffLine { text: string; changed: boolean }

// Lines only; a long text is compared in O(n*m) of its line counts, which a clipped proposal keeps small.
export function lineDiff(before: string, after: string): { before: DiffLine[]; after: DiffLine[] } {
  const a = before.split('\n'), b = after.split('\n');
  const keep: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) keep[i]![j] = a[i] === b[j] ? keep[i + 1]![j + 1]! + 1 : Math.max(keep[i + 1]![j]!, keep[i]![j + 1]!);
  const left: DiffLine[] = [], right: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { left.push({ text: a[i]!, changed: false }); right.push({ text: b[j]!, changed: false }); i++; j++; }
    else if (j >= b.length || (i < a.length && keep[i + 1]![j]! >= keep[i]![j + 1]!)) left.push({ text: a[i++]!, changed: true });
    else right.push({ text: b[j++]!, changed: true });
  }
  return { before: left, after: right };
}
