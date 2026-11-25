import { isIP } from 'node:net';
import { embeddedIPv4 } from './classify.ts';

export interface EgressLists { allow: readonly string[] | null; deny: readonly string[] }

// One spelling per host: lower case, no brackets or trailing dots, IPv4 and IPv6 in the form URL parsing gives them.
export function normalHost(text: string): string | null {
  let t = text.trim().toLowerCase();
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(t);
  if (bracketed) t = bracketed[1]!;
  else if (isIP(t) !== 6) t = t.replace(/:\d{1,5}$/, '');
  t = t.replace(/\.+$/, '');
  if (!t) return null;
  try {
    const host = new URL(`http://${isIP(t) === 6 ? `[${t}]` : t}/`).hostname.replace(/\.+$/, '');
    const bare = host.startsWith('[') ? host.slice(1, -1) : host;
    // An IPv6 form that carries an IPv4 address reaches that address, so a rule naming either matches both.
    return embeddedIPv4(bare) ?? bare;
  } catch { return null; }
}

// A rule names a host and everything below it; "*.x.com" names only what is below x.com; an address names only itself.
export function ruleMatches(host: string, rule: string): boolean {
  const h = normalHost(host);
  const below = rule.trim().startsWith('*.');
  const r = normalHost(below ? rule.trim().slice(2) : rule);
  if (!h || !r) return false;
  if (isIP(h) || isIP(r)) return !below && h === r;
  return (!below && h === r) || h.endsWith(`.${r}`);
}

// extra: what the runtime itself needs on top of the allow-list; a deny still wins over it.
export function egressRefusal(host: string, lists: EgressLists, extra: readonly string[] = []): string | null {
  const h = normalHost(host);
  if (!h) return `${host} is not a host name.`;
  if (lists.deny.some((r) => ruleMatches(h, r))) return `the project's policy denies ${h}`;
  if (lists.allow !== null && ![...lists.allow, ...extra].some((r) => ruleMatches(h, r))) return `${h} is not on the project's network policy`;
  return null;
}

// A name rule matches names; an address rule also meets every address a name resolves to, so a.b.c.d.nip.io or a
// look-alike name cannot reach an address the policy denies. A denied name is still reachable by its bare address.
export function deniedAddress(addresses: readonly string[], lists: EgressLists): string | null {
  const ipRules = lists.deny.filter((r) => isIP(normalHost(r) ?? ''));
  const hit = addresses.map((a) => normalHost(a)).find((a) => a && ipRules.some((r) => ruleMatches(a, r)));
  return hit ? `it resolves to ${hit}, which the project's policy denies` : null;
}

export const hasEgressLists = (lists: EgressLists): boolean => lists.allow !== null || lists.deny.length > 0;
