const ASSIGNMENT = /(?:^|[;&|\n]\s*)([A-Za-z_]\w*)=(?:"([^"$`]*)"|'([^']*)'|([^\s;&|"'$`]*))/g;
const REFERENCE = /\$(?:\{(\w+)\}|(\w+))/g;
const ALIAS = /(?:^|[;&|\n]\s*)(?:(?:set-alias|new-alias|sal|nal)\s+(?:-name\s+)?([\w-]+)\s+(?:-value\s+)?([\w.-]+)|alias\s+([\w-]+)=(?:"([^"$`]*)"|'([^']*)'|([^\s;&|"']+)))/gi;
const BRACES = /\{([^{}\s,]*(?:,[^{}\s,]*)+)\}/g;

// The command as a shell would expand it for plain NAME=literal assignments, aliases and {a,b} lists, so the rules read what runs.
export function expandSimple(text: string): string {
  const vars = new Map<string, string>();
  for (const m of text.matchAll(ASSIGNMENT)) vars.set(m[1], m[2] ?? m[3] ?? m[4] ?? '');
  let out = text;
  for (let i = 0; vars.size && i < 3; i++) out = out.replace(REFERENCE, (all, a, b) => vars.get(a ?? b) ?? all);
  for (const m of text.matchAll(ALIAS)) {
    const name = (m[1] ?? m[3]).replace(/[\\^$.*+?()[\]{}|-]/g, '\\$&');
    out = out.replace(new RegExp(`(^|[;&|\\n(]\\s*)${name}(?=\\s|$|;)`, 'gi'), (_, lead: string) => lead + (m[2] ?? m[4] ?? m[5] ?? m[6]));
  }
  return out.replace(BRACES, (_, list: string) => list.split(',').join(' '));
}
