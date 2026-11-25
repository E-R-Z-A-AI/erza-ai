export type UrlPattern = { scheme: string; host: string; wildcard: boolean; port: number; pathPrefix: string; exactPath: boolean };

const PORTS: Record<string, number> = { https: 443, http: 80 };
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}$/;
const portOf = (u: URL) => (u.port ? Number(u.port) : PORTS[u.protocol.slice(0, -1)] ?? -1);

// Decided on the parsed form only: dot segments, %2e, case and trailing dots are normalised before anything is compared.
export function parsePattern(p: string, schemes: readonly string[]): UrlPattern | string {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)(\/[^?#]*)?$/i.exec(p.trim());
  if (!m) return 'The pattern must be scheme://host/path, with no query or fragment.';
  const scheme = m[1].toLowerCase();
  if (!schemes.includes(scheme)) return `The scheme ${scheme} is not allowed (ACC_WORKFLOW_REQUEST_SCHEMES: ${schemes.join(', ')}).`;
  const authority = m[2].toLowerCase();
  if (authority.includes('@')) return 'The pattern may not carry a user name or password.';
  const [rawHost, rawPort, extra] = authority.split(':');
  if (extra !== undefined) return 'The pattern host is not a name.';
  const wildcard = rawHost.startsWith('*.');
  const host = (wildcard ? rawHost.slice(2) : rawHost).replace(/\.$/, '');
  if (!HOST.test(host)) return 'The pattern host must be a name like api.example.com or *.example.com; a bare *, an IP address or localhost is not allowed.';
  const port = rawPort === undefined ? PORTS[scheme] ?? -1 : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return 'The pattern port is not a port.';
  const rawPath = m[3] ?? '/';
  const exactPath = !rawPath.endsWith('*');
  let pathPrefix: string;
  try { pathPrefix = new URL(`${scheme}://${host}${exactPath ? rawPath : rawPath.slice(0, -1)}`).pathname; } catch { return 'The pattern path cannot be read.'; }
  if (!exactPath && rawPath.slice(0, -1).includes('*')) return 'Only a trailing * is allowed in the pattern path.';
  return { scheme, host, wildcard, port, pathPrefix, exactPath };
}

// Null when the address is inside the pattern; else why not.
export function matchUrl(p: UrlPattern, url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return 'The address is not a valid URL.'; }
  if (u.username || u.password) return 'The address may not carry a user name or password.';
  if (u.protocol.slice(0, -1) !== p.scheme) return `The address must use ${p.scheme}.`;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (u.hostname.endsWith('.')) return 'The address host may not end with a dot.';
  const hostOk = p.wildcard ? host.endsWith(`.${p.host}`) : host === p.host;
  if (!hostOk) return `The address host ${host} is outside the allowed ${p.wildcard ? `*.${p.host}` : p.host}.`;
  if (portOf(u) !== p.port) return `The address port ${portOf(u)} is not the allowed ${p.port}.`;
  const pathOk = p.exactPath ? u.pathname === p.pathPrefix : u.pathname.startsWith(p.pathPrefix);
  return pathOk ? null : `The address path ${u.pathname} is outside the allowed ${p.pathPrefix}${p.exactPath ? '' : '*'}.`;
}

// A signed request is its own tool for approvals and the manifest, so a grant for the plain one never covers the account.
export const signedKey = (key: string, connectionId: string | undefined): string => (connectionId ? `${key}@${connectionId}` : key);

export const requestKey = (method: string, p: UrlPattern) => `request:${method}:${p.wildcard ? '*.' : ''}${p.host}${p.pathPrefix}`;
