import { SECRET_REF } from '../nodes/tool/secret-ref.ts';

export const ANY_HOST = '*';

function walk(value: unknown, visit: (text: string, key: string | null) => void, key: string | null = null): void {
  if (typeof value === 'string') visit(value, key);
  else if (Array.isArray(value)) value.forEach((v) => walk(v, visit, key));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, visit, k);
}

const hostOf = (raw: string): string => raw.trim().split(/\s/)[0]!.split('@').pop()!.replace(/:\d+$/, '').toLowerCase();

export function hostsIn(config: unknown): string[] {
  const out = new Set<string>();
  walk(config, (text) => {
    for (const m of text.matchAll(/https?:\/\/([^/?#"']*)/gi)) out.add(m[1]!.includes('{{') ? ANY_HOST : hostOf(m[1]!));
  });
  const url = (config as { url?: unknown } | null)?.url;
  if (url !== undefined && typeof url !== 'string') out.add(ANY_HOST);
  else if (typeof url === 'string' && !/^https?:\/\//i.test(url.trim())) out.add(ANY_HOST);
  out.delete('');
  return [...out];
}

export function secretsIn(config: unknown): string[] {
  const out = new Set<string>();
  walk(config, (text) => { for (const m of text.matchAll(SECRET_REF)) out.add(m[1]!); });
  return [...out];
}

export function profilesIn(config: unknown): string[] {
  const out = new Set<string>();
  walk(config, (text, key) => { if ((key === 'profileId' || key === 'fallbackProfileIds') && text) out.add(text); });
  return [...out];
}
