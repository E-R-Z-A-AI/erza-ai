export const isComposeFile = (name: string) => /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(name);
export const isEnvExample = (name: string) => /^\.env\.(example|sample|template)$/.test(name);

// The keys directly under the top-level services key; enough for names without a YAML parser.
export function composeServices(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^services:\s*(#.*)?$/.test(l));
  if (start < 0) return [];
  const out: string[] = [];
  let indent: number | null = null;
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const lead = line.length - line.trimStart().length;
    if (lead === 0) break;
    indent ??= lead;
    const key = lead === indent ? /^\s*["']?([\w.-]+)["']?\s*:/.exec(line)?.[1] : undefined;
    if (key) out.push(key);
  }
  return out;
}

// Names only: a value in an example file can still be a real secret someone pasted.
export function envNames(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map((l) => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1]).filter((n): n is string => !!n))];
}
