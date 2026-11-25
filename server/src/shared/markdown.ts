import type { Section } from '../../../contracts/api.ts';

export function splitFrontmatter(markdown: string): { fields: Record<string, string>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown);
  if (!match) return { fields: {}, body: markdown };
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const m = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (m) fields[m[1]] = m[2].replace(/\s+#.*$/, '').trim();
  }
  return { fields, body: markdown.slice(match[0].length) };
}

export function listField(value: string | undefined): string[] {
  if (!value) return [];
  return value.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

export function sections(body: string): Section[] {
  const result: Section[] = [];
  let current: Section | null = null;
  for (const line of body.split(/\r?\n/)) {
    const h = /^##\s+(.+)$/.exec(line);
    if (h) { if (current) result.push(current); current = { heading: h[1].trim(), text: '' }; continue; }
    if (current) current.text += `${line}\n`;
  }
  if (current) result.push(current);
  return result.map((s) => ({ heading: s.heading, text: s.text.trim() }));
}
