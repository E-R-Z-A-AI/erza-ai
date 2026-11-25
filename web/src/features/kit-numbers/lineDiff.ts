// A unified diff of two texts by lines: '+' added, '-' removed, ' ' kept, '@@' where a far-apart change starts.
// shortcut: plain LCS, quadratic in lines; fine for the docs a draft is made for (capped by ACC_KIT_DRAFT_DOC_CHARS).
export function lineDiff(before: string, after: string, context = 2): string {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const ops: { t: ' ' | '+' | '-'; line: string }[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push({ t: ' ', line: a[i] }); i++; j++; }
    else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) { ops.push({ t: '-', line: a[i] }); i++; }
    else { ops.push({ t: '+', line: b[j] }); j++; }
  }
  const near = ops.map((_, k) => ops.slice(Math.max(0, k - context), k + context + 1).some((o) => o.t !== ' '));
  const out: string[] = [];
  ops.forEach((o, k) => {
    if (!near[k]) return;
    if (k > 0 && !near[k - 1] && out.length) out.push('@@');
    out.push(`${o.t}${o.line}`);
  });
  return out.join('\n');
}
