export function minimalEnv(source: NodeJS.ProcessEnv, allow: string[]): NodeJS.ProcessEnv {
  const wanted = new Set(allow.map((n) => n.toUpperCase()));
  return Object.fromEntries(Object.entries(source).filter(([name, value]) => value !== undefined && wanted.has(name.toUpperCase())));
}
