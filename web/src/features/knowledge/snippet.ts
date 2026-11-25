type Mark = [number, number];

// Markdown a reader should not see; snippets arrive with their lines joined, so markers match after any space, not only at a line start.
const RULES: [RegExp, string | ((m: RegExpExecArray) => string)][] = [
  [/(?:\|\s*)?\|?(?:\s*:?-{3,}:?\s*\|)+(?:\s*:?-{3,}:?)?(?:\s*\|)?/g, ' · '],
  [/(?<=^|\s)(?:#{1,6}|>)\s+/g, ''],
  [/(?<=^|\s)-{3,}(?=\s|$)/g, ''],
  [/^\s*\|\s*|\s*\|\s*$/gm, ''],
  [/\s*\|\s*/g, ' · '],
  [/\*\*|__|`/g, ''],
  [/!?\[([^\]]*)\]\([^)]*\)/g, (m) => m[1]],
];
const SPACES: typeof RULES = [[/\s+/g, ' ']];

interface Edit { start: number; end: number; text: string }

function editsOf(source: string, rules: typeof RULES): Edit[] {
  const edits: Edit[] = [];
  for (const [re, to] of rules) {
    for (const m of source.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      const text = typeof to === 'string' ? to : to(m as unknown as RegExpExecArray);
      if (text === m[0] || edits.some((e) => start < e.end && end > e.start)) continue;
      edits.push({ start, end, text });
    }
  }
  return edits.sort((a, b) => a.start - b.start);
}

// The cleaned passage, with each highlight moved to where its words now sit.
export function cleanSnippet(snippet: string, marks: Mark[]): { text: string; marks: Mark[] } {
  const first = rewrite(snippet, marks, RULES);
  return rewrite(first.text, first.marks, SPACES);
}

function rewrite(snippet: string, marks: Mark[], rules: typeof RULES): { text: string; marks: Mark[] } {
  const edits = editsOf(snippet, rules);
  const map: number[] = new Array(snippet.length + 1);
  let out = '';
  let at = 0;
  for (const e of edits) {
    for (; at < e.start; at++) { map[at] = out.length; out += snippet[at]; }
    for (; at < e.end; at++) map[at] = out.length;
    out += e.text;
  }
  for (; at < snippet.length; at++) { map[at] = out.length; out += snippet[at]; }
  map[snippet.length] = out.length;
  const lead = out.length - out.trimStart().length;
  const text = out.trim();
  const moved = marks
    .filter(([s, e]) => s >= 0 && e <= snippet.length && s < e)
    .map(([s, e]): Mark => [Math.max(0, map[s] - lead), Math.min(text.length, map[e] - lead)])
    .filter(([s, e]) => s < e);
  return { text, marks: moved };
}
