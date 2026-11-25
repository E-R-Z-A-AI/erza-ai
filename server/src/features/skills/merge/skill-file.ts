const PLAIN = /^[A-Za-z0-9][\w .,()*/@+=-]*$/;

const scalar = (value: string) => value.replace(/\s+/g, ' ').trim();

// Frontmatter the library's own parser reads back exactly: plain values when safe, folded blocks otherwise.
export function renderSkill(fields: Record<string, string>, metadata: Record<string, string>, body: string): string {
  const { name, description, ...rest } = fields;
  const lines: string[] = [];
  for (const [key, raw] of Object.entries({ name, description, ...rest })) {
    const value = scalar(raw ?? '');
    if (value) lines.push(PLAIN.test(value) ? `${key}: ${value}` : `${key}: >-\n  ${value}`);
  }
  const meta = Object.entries(metadata).map(([k, v]) => [k, scalar(v)]).filter(([, v]) => v);
  if (meta.length) lines.push('metadata:', ...meta.map(([k, v]) => `  ${k}: ${PLAIN.test(v) ? v : JSON.stringify(v)}`));
  return `---\n${lines.join('\n')}\n---\n\n${body.replace(/^\s+/, '')}`;
}
