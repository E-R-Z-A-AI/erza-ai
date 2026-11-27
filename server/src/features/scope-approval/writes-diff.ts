// The end of the JSON array whose '[' is at `open`, skipping brackets inside strings.
function arrayEnd(text: string, open: number): number {
  let depth = 0;
  let inString = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (inString) { if (ch === '\\') i++; else if (ch === '"') inString = false; continue; }
    if (ch === '"') inString = true;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) return i;
  }
  throw new Error('contract.json has no closed list of allowed writes.');
}

// The contract.json text with the paths appended to `writes`, every other byte of the file left as it was.
export function widenWrites(text: string, add: string[]): { text: string; before: string[] } {
  const raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as { writes?: unknown };
  if (!Array.isArray(raw.writes) || raw.writes.some((w) => typeof w !== 'string')) throw new Error('contract.json has no list of allowed writes to widen.');
  const before = raw.writes as string[];
  const fresh = add.filter((a) => !before.includes(a));
  const key = /"writes"\s*:\s*\[/.exec(text);
  if (!key) throw new Error('contract.json has no list of allowed writes to widen.');
  const open = key.index + key[0].length - 1;
  const close = arrayEnd(text, open);
  const body = text.slice(open + 1, close);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lastLine = /(?:^|\n)([ \t]*)"(?:[^"\\]|\\.)*"[ \t]*\r?\n?[ \t]*$/.exec(body);
  const spliced = body.includes('\n') && before.length && lastLine
    ? `${body.trimEnd()}${fresh.map((p) => `,${eol}${lastLine[1]}${JSON.stringify(p)}`).join('')}${body.slice(body.trimEnd().length)}`
    : `${[...before, ...fresh].map((p) => JSON.stringify(p)).join(', ')}`;
  const next = text.slice(0, open + 1) + spliced + text.slice(close);
  const check = JSON.parse(next.charCodeAt(0) === 0xfeff ? next.slice(1) : next) as { writes: string[] };
  if (check.writes.join('\n') !== [...before, ...fresh].join('\n')) throw new Error('contract.json could not be widened without changing something else.');
  return { text: next, before };
}

// What the file gains, as the person will read it: the paths appended to the list, after the last one already there.
export function writesDiff(ref: string, before: string[], add: string[]): string {
  const q = (p: string) => JSON.stringify(p);
  const last = before.at(-1);
  return [`--- ${ref}/contract.json`, '  "writes": [', ...(before.length > 1 ? ['    ...'] : []), ...(last === undefined ? [] : [`    ${q(last)},`]), ...add.map((p, n) => `+   ${q(p)}${n < add.length - 1 ? ',' : ''}`), '  ],'].join('\n');
}
