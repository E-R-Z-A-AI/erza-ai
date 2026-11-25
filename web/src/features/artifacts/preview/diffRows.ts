export interface Side { n: number; text: string; kind: 'same' | 'removed' | 'added' }
export interface Row { left: Side | null; right: Side | null }
export interface Hunk { header: string; rows: Row[] }

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

// A unified diff as side-by-side rows: unchanged lines on both sides, a removed run paired line by line with the
// added run that replaced it. The inline view reads the same rows, removed before added.
export function diffHunks(unified: string): Hunk[] {
  const hunks: Hunk[] = [];
  let hunk: Hunk | null = null;
  let left = 0;
  let right = 0;
  let removed: Side[] = [];
  let added: Side[] = [];
  const flush = () => {
    if (!hunk) return;
    for (let i = 0; i < Math.max(removed.length, added.length); i++) hunk.rows.push({ left: removed[i] ?? null, right: added[i] ?? null });
    removed = []; added = [];
  };
  for (const line of unified.split(/\r?\n/)) {
    const m = HUNK.exec(line);
    if (m) { flush(); hunk = { header: m[3].trim(), rows: [] }; hunks.push(hunk); left = Number(m[1]); right = Number(m[2]); continue; }
    if (!hunk || line.startsWith('\\')) continue;
    if (line.startsWith('-')) removed.push({ n: left++, text: line.slice(1), kind: 'removed' });
    else if (line.startsWith('+')) added.push({ n: right++, text: line.slice(1), kind: 'added' });
    else if (line.startsWith(' ')) { flush(); hunk.rows.push({ left: { n: left++, text: line.slice(1), kind: 'same' }, right: { n: right++, text: line.slice(1), kind: 'same' } }); }
  }
  flush();
  return hunks;
}

export function inlineSides(h: Hunk): Side[] {
  const out: Side[] = [];
  let removed: Side[] = [];
  let added: Side[] = [];
  const flush = () => { out.push(...removed, ...added); removed = []; added = []; };
  for (const r of h.rows) {
    if (r.left?.kind === 'same') { flush(); out.push(r.left); continue; }
    if (r.left) removed.push(r.left);
    if (r.right) added.push(r.right);
  }
  flush();
  return out;
}
