export interface SkillHead { fields: Record<string, string>; metadata: Record<string, string>; body: string }

const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2');

// The YAML subset SKILL.md frontmatter uses: scalars, folded and literal blocks, short lists, one nested map.
// A head cut off before its closing fence is still read, so only the first part of a large file is needed.
export function parseSkillHead(text: string): SkillHead {
  const clean = text.replace(/^﻿/, '');
  const open = /^---[ \t]*\r?\n/.exec(clean);
  if (!open) return { fields: {}, metadata: {}, body: clean };
  const rest = clean.slice(open[0].length);
  const close = /^---[ \t]*$/m.exec(rest);
  const lines = (close ? rest.slice(0, close.index) : rest).split(/\r?\n/);
  const fields: Record<string, string> = {};
  const metadata: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = m[1];
    const value = m[2].trim();
    const block: string[] = [];
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || (lines[i + 1].trim() === '' && block.length > 0))) block.push(lines[++i]);
    if (/^[>|][+-]?$/.test(value)) fields[key] = block.map((l) => l.trim()).join(value.startsWith('|') ? '\n' : ' ').trim();
    else if (value !== '') fields[key] = unquote(value);
    else if (block.some((l) => /^\s*-\s+/.test(l))) fields[key] = block.map((l) => unquote(l.replace(/^\s*-\s+/, ''))).filter(Boolean).join(', ');
    else {
      for (const line of block) {
        const nested = /^\s+([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(line);
        if (nested && key === 'metadata') metadata[nested[1]] = unquote(nested[2]);
      }
    }
  }
  return { fields, metadata, body: close ? rest.slice(close.index + close[0].length).replace(/^(\r?\n)+/, '') : '' };
}
